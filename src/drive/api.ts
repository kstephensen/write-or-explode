/**
 * Save to Google Drive: the Drive REST calls and where a draft goes.
 *
 * Only the drive.file scope is used, so the app sees just the files it made
 * and the folders you pick for it. No DOM and no Google scripts here (see
 * google.ts), and fetch and storage are passed in, so this is easy to test.
 */
import { readJSON, remove, writeJSON } from "../lib/storage";
import { KEYS } from "../lib/keys";
import { prefsEdited } from "../lib/prefsEvents";

export { DRIVE_SCOPE } from "../../shared/google";
/** OAuth web client ID. Public: it's sent to Google in the browser anyway. */
export { GOOGLE_CLIENT_ID as CLIENT_ID } from "../../shared/google";
/** Cloud project number, used as the Picker's app ID. Public. */
export const APP_ID = "82995712065";
export const APP_FOLDER_NAME = "Write or Explode";

const FOLDER_MIME = "application/vnd.google-apps.folder";
export const GOOGLE_DOC_MIME = "application/vnd.google-apps.document";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
/** Marks the folder this app made, so it's found again even if renamed or moved. */
const APP_PROPERTY = { key: "woe", value: "drafts" };
const RATE_LIMIT_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded"]);
/** A 403 about the whole account, not the folder: another folder wouldn't help. */
const QUOTA_REASON = "storageQuotaExceeded";

type FetchFn = typeof fetch;

export interface DriveFolder {
  id: string;
  name: string;
}

export interface DriveFile {
  id: string;
  name: string;
}

export class DriveError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly reason?: string,
  ) {
    super(message);
    this.name = "DriveError";
  }
}

/**
 * Drive only works where Google knows the page's origin: the live site and
 * localhost. Not file://, preview URLs or 127.0.0.1.
 */
export function isDriveOrigin(loc: Pick<Location, "protocol" | "hostname">): boolean {
  if (loc.protocol === "https:") return loc.hostname === "writeorexplode.com" || loc.hostname === "www.writeorexplode.com";
  return loc.protocol === "http:" && loc.hostname === "localhost";
}

/** Plain words for a failed Drive request. */
export function describeError(status: number | undefined, saveKeys = "⌘⇧S"): string {
  if (status === undefined) return "Couldn’t reach Google Drive. Check your connection, or export instead.";
  if (status === 401) return `Your Google sign-in ran out. Press ${saveKeys} to sign in again.`;
  if (status === 429 || status >= 500) return "Google Drive is busy. Try again in a moment.";
  return `Drive didn’t save it (error ${status}). Your draft is still here.`;
}

// ---------- The chosen folder ----------

export function loadChosenFolder(storage?: Storage): DriveFolder | null {
  const f = readJSON<unknown>(KEYS.driveFolder, null, storage) as Partial<DriveFolder> | null;
  if (!f || typeof f !== "object" || typeof f.id !== "string" || !f.id) return null;
  return { id: f.id, name: typeof f.name === "string" && f.name ? f.name : "your folder" };
}

export function saveChosenFolder(f: DriveFolder, storage?: Storage): void {
  writeJSON(KEYS.driveFolder, { id: f.id, name: f.name }, storage);
  prefsEdited();
}

export function clearChosenFolder(storage?: Storage): void {
  remove(KEYS.driveFolder, storage);
  prefsEdited();
}

// ---------- REST ----------

async function api<T>(fetchFn: FetchFn, token: string, url: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetchFn(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...init.headers } });
  } catch {
    throw new DriveError(describeError(undefined));
  }
  if (!res.ok) {
    let reason: string | undefined;
    try {
      const body = (await res.json()) as { error?: { errors?: Array<{ reason?: string }>; status?: string } };
      reason = body.error?.errors?.[0]?.reason ?? body.error?.status;
    } catch {
      /* not JSON */
    }
    if (res.status === 403 && reason === QUOTA_REASON) {
      throw new DriveError("Your Google Drive is full, so it wasn’t saved. Your draft is still here.", res.status, reason);
    }
    const status = res.status === 403 && reason && RATE_LIMIT_REASONS.has(reason) ? 429 : res.status;
    throw new DriveError(describeError(status), res.status, reason);
  }
  return (await res.json()) as T;
}

/** 404, or a 403 that isn't a rate limit or a full Drive: this folder can't take the file. */
function folderRefused(e: unknown): boolean {
  if (!(e instanceof DriveError)) return false;
  if (e.status === 404) return true;
  return e.status === 403 && !(e.reason && (RATE_LIMIT_REASONS.has(e.reason) || e.reason === QUOTA_REASON));
}

export function multipartBody(metadata: object, content: string, mimeType: string, boundary: string): string {
  return [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(metadata),
    `--${boundary}`,
    `Content-Type: ${mimeType}; charset=UTF-8`,
    "",
    content,
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

export interface DraftUpload {
  name: string;
  content: string;
  /** The content's type, such as text/markdown. */
  mimeType: string;
  /** A Google type to turn it into as it's saved, such as GOOGLE_DOC_MIME. */
  convertTo?: string;
}

/** Create the file in one folder (multipart upload). */
export function uploadFile(token: string, file: DraftUpload, parentId: string, fetchFn: FetchFn = fetch): Promise<DriveFile> {
  const boundary = `woe-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  // Drive converts the content when the metadata names a Google type (Markdown → Docs).
  const metadata = { name: file.name, mimeType: file.convertTo ?? file.mimeType, parents: [parentId] };
  return api<DriveFile>(fetchFn, token, `${UPLOAD}?uploadType=multipart&fields=id,name`, {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body: multipartBody(metadata, file.content, file.mimeType, boundary), // fetch sends strings as UTF-8
  });
}

/** The app's own folder, if it's been made: for linking to it before a save. */
export function loadAppFolderId(storage?: Storage): string | null {
  const cached = readJSON<{ id?: unknown } | null>(KEYS.driveAppFolder, null, storage);
  return cached && typeof cached.id === "string" && cached.id ? cached.id : null;
}

/** Find or create the app's own "Write or Explode" folder, and remember its ID. */
export async function ensureAppFolder(token: string, fetchFn: FetchFn = fetch, storage?: Storage): Promise<string> {
  const cached = readJSON<{ id?: unknown } | null>(KEYS.driveAppFolder, null, storage);
  if (cached && typeof cached.id === "string") {
    try {
      const f = await api<{ id: string; trashed?: boolean }>(
        fetchFn,
        token,
        `${API}/files/${encodeURIComponent(cached.id)}?fields=id,trashed`,
      );
      if (!f.trashed) return f.id;
    } catch (e) {
      if (!folderRefused(e)) throw e;
    }
    remove(KEYS.driveAppFolder, storage);
  }

  // With drive.file the search only sees what this app made.
  const q =
    `mimeType = '${FOLDER_MIME}' and trashed = false and ` +
    `appProperties has { key='${APP_PROPERTY.key}' and value='${APP_PROPERTY.value}' }`;
  const list = await api<{ files?: Array<{ id: string }> }>(
    fetchFn,
    token,
    `${API}/files?${new URLSearchParams({ q, spaces: "drive", fields: "files(id)", pageSize: "1" })}`,
  );
  let id = list.files?.[0]?.id;
  if (!id) {
    const created = await api<{ id: string }>(fetchFn, token, `${API}/files?fields=id`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({
        name: APP_FOLDER_NAME,
        mimeType: FOLDER_MIME,
        appProperties: { [APP_PROPERTY.key]: APP_PROPERTY.value },
      }),
    });
    id = created.id;
  }
  writeJSON(KEYS.driveAppFolder, { id }, storage);
  return id;
}

export interface SaveResult {
  file: DriveFile;
  folder: DriveFolder;
  /** The chosen folder that refused the file (it's been forgotten), if any. */
  fellBackFrom?: DriveFolder;
}

/**
 * Save to the chosen folder. If it's gone or won't take the file (404/403),
 * forget it and save to the app's own folder instead.
 */
export async function saveToDrive(token: string, file: DraftUpload, fetchFn: FetchFn = fetch, storage?: Storage): Promise<SaveResult> {
  const chosen = loadChosenFolder(storage);
  let fellBackFrom: DriveFolder | undefined;
  if (chosen) {
    try {
      return { file: await uploadFile(token, file, chosen.id, fetchFn), folder: chosen };
    } catch (e) {
      if (!folderRefused(e)) throw e;
      clearChosenFolder(storage);
      fellBackFrom = chosen;
    }
  }
  const id = await ensureAppFolder(token, fetchFn, storage);
  const saved = await uploadFile(token, file, id, fetchFn);
  return { file: saved, folder: { id, name: APP_FOLDER_NAME }, fellBackFrom };
}

/**
 * Move a file the app made into another folder: used to move a just-saved
 * draft into the folder you pick. A picked folder is open to the app, so
 * drive.file is enough.
 */
export function moveFile(token: string, fileId: string, fromId: string, toId: string, fetchFn: FetchFn = fetch): Promise<DriveFile> {
  const qs = new URLSearchParams({ addParents: toId, removeParents: fromId, fields: "id,name" });
  return api<DriveFile>(fetchFn, token, `${API}/files/${encodeURIComponent(fileId)}?${qs}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: "{}",
  });
}

/** The folder's page in Drive, or null if the ID isn't a plain Drive ID. */
export function folderLink(id: string): string | null {
  return /^[\w-]+$/.test(id) ? `https://drive.google.com/drive/folders/${id}` : null;
}
