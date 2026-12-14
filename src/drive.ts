/**
 * Google Drive export, entirely client-side:
 * - Google Identity Services (GIS) token model for an access token
 * - Drive REST API v3 via fetch
 *
 * Only the drive.file scope is requested, so the app can see and touch only
 * files it created itself.
 */
import { readJSON, remove, writeJSON } from "./storage";
import { isoDate } from "./text";

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const FOLDER_NAME = "Write or Explode Drafts";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const DOC_MIME = "application/vnd.google-apps.document";
const FOLDER_KEY = "woe.driveFolderId";
const GIS_SRC = "https://accounts.google.com/gsi/client";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";

type FetchFn = typeof fetch;

export class DriveError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "DriveError";
  }
}

export function getClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "").trim();
}

/** "<YYYY-MM-DD> — <title or 'Draft'>" */
export function docName(title: string, date: Date): string {
  return `${isoDate(date)} — ${title.trim() || "Draft"}`;
}

// ---------- REST ----------

async function api<T>(fetchFn: FetchFn, token: string, url: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetchFn(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...init.headers } });
  } catch {
    throw new DriveError("Couldn’t reach Google Drive. Check your connection and try again.");
  }
  if (!res.ok) {
    let detail = "";
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      detail = body.error?.message ?? "";
    } catch {
      /* not JSON */
    }
    throw new DriveError(describeStatus(res.status, detail), res.status);
  }
  return (await res.json()) as T;
}

export function describeStatus(status: number, detail = ""): string {
  if (status === 401) return "Your Google sign-in expired. Click Save to Google Drive again.";
  if (status === 403) {
    return `Google Drive refused the request${detail ? `: ${detail}` : ""}. Make sure the Drive API is enabled for this OAuth client.`;
  }
  if (status === 429 || status >= 500) return "Google Drive is busy right now. Try again in a moment.";
  return `Google Drive error (${status})${detail ? `: ${detail}` : ""}.`;
}

/**
 * Find or create the "Write or Explode Drafts" folder and cache its ID. With
 * drive.file, the search only sees folders this app created, which is
 * exactly what we want.
 */
export async function ensureFolder(token: string, fetchFn: FetchFn = fetch, storage?: Storage): Promise<string> {
  const cached = readJSON<string | null>(FOLDER_KEY, null, storage);
  if (cached) {
    try {
      const f = await api<{ id: string; trashed?: boolean }>(
        fetchFn,
        token,
        `${API}/files/${encodeURIComponent(cached)}?fields=id,trashed`,
      );
      if (!f.trashed) return f.id;
    } catch (e) {
      if (!(e instanceof DriveError) || (e.status !== 404 && e.status !== 403)) throw e;
    }
    remove(FOLDER_KEY, storage);
  }

  const q = `name = '${FOLDER_NAME}' and mimeType = '${FOLDER_MIME}' and trashed = false and 'root' in parents`;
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
      body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME }),
    });
    id = created.id;
  }
  writeJSON(FOLDER_KEY, id, storage);
  return id;
}

export function multipartBody(metadata: object, text: string, boundary: string): string {
  return [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(metadata),
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "",
    text,
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

export interface CreatedDoc {
  id: string;
  webViewLink: string;
}

/** Upload plain text as a new, editable Google Doc (Drive converts it because of the Docs mimeType). */
export async function createDoc(
  token: string,
  opts: { name: string; text: string; folderId: string },
  fetchFn: FetchFn = fetch,
): Promise<CreatedDoc> {
  const boundary = `woe-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  const metadata = { name: opts.name, mimeType: DOC_MIME, parents: [opts.folderId] };
  return api<CreatedDoc>(fetchFn, token, `${UPLOAD}?uploadType=multipart&fields=id,webViewLink`, {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body: multipartBody(metadata, opts.text, boundary), // fetch sends strings as UTF-8
  });
}

export async function saveDraftToDrive(
  token: string,
  draft: { text: string; title: string; date: Date },
  fetchFn: FetchFn = fetch,
  storage?: Storage,
): Promise<CreatedDoc> {
  const folderId = await ensureFolder(token, fetchFn, storage);
  return createDoc(token, { name: docName(draft.title, draft.date), text: draft.text, folderId }, fetchFn);
}

// ---------- Auth (Google Identity Services, token model) ----------

interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  requestAccessToken(overrides?: { prompt?: string }): void;
}

declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient(config: {
            client_id: string;
            scope: string;
            callback: (resp: TokenResponse) => void;
            error_callback?: (err: { type: string; message?: string }) => void;
          }): TokenClient;
          hasGrantedAllScopes(resp: TokenResponse, ...scopes: string[]): boolean;
        };
      };
    };
  }
}

let gisPromise: Promise<void> | null = null;

/** Load the GIS script once. Safe to call early (e.g. when the completion screen opens). */
export function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  gisPromise ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = GIS_SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gisPromise = null;
      s.remove();
      reject(new DriveError("Couldn’t load Google sign-in. Check your connection (and any content blockers) and try again."));
    };
    document.head.append(s);
  });
  return gisPromise;
}

/**
 * Wraps a GIS token client. Call requestToken() directly from a click
 * handler: when GIS is already loaded, the consent popup opens within the
 * user gesture, so popup blockers allow it.
 */
export class DriveAuth {
  private client: TokenClient | null = null;
  private token: { value: string; expiresAt: number } | null = null;
  private pending: { resolve: (t: string) => void; reject: (e: Error) => void } | null = null;

  constructor(private readonly clientId: string) {}

  /** Forget the token (e.g. after a 401). */
  invalidate(): void {
    this.token = null;
  }

  requestToken(): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt - 60_000) return Promise.resolve(this.token.value);
    if (this.pending) this.pending.reject(new DriveError("Superseded by a newer sign-in request."));
    const promise = new Promise<string>((resolve, reject) => {
      this.pending = { resolve, reject };
    });
    if (window.google?.accounts?.oauth2) {
      this.open(); // synchronous: still inside the click's user activation
    } else {
      loadGis().then(
        () => this.open(),
        (e: Error) => this.settle(e),
      );
    }
    return promise;
  }

  private open(): void {
    try {
      this.client ??= window.google!.accounts.oauth2.initTokenClient({
        client_id: this.clientId,
        scope: DRIVE_SCOPE,
        callback: (resp) => this.onToken(resp),
        error_callback: (err) => this.onPopupError(err),
      });
      this.client.requestAccessToken(this.token ? { prompt: "" } : undefined);
    } catch {
      this.settle(new DriveError("Google sign-in failed to start. Check the OAuth Client ID."));
    }
  }

  private onToken(resp: TokenResponse): void {
    if (resp.error || !resp.access_token) {
      const msg =
        resp.error === "access_denied"
          ? "Google access wasn’t granted, so the draft wasn’t saved."
          : `Google sign-in failed${resp.error_description ? `: ${resp.error_description}` : resp.error ? ` (${resp.error})` : ""}.`;
      this.settle(new DriveError(msg));
      return;
    }
    if (!window.google!.accounts.oauth2.hasGrantedAllScopes(resp, DRIVE_SCOPE)) {
      this.settle(new DriveError("Google Drive access wasn’t granted. Tick the Drive checkbox on the consent screen and try again."));
      return;
    }
    const ttl = Number(resp.expires_in ?? 3600) * 1000;
    this.token = { value: resp.access_token, expiresAt: Date.now() + ttl };
    this.settle(null, resp.access_token);
  }

  private onPopupError(err: { type: string }): void {
    const msg =
      err.type === "popup_failed_to_open"
        ? "The Google sign-in popup was blocked. Allow popups for this site and try again."
        : err.type === "popup_closed"
          ? "Google sign-in was closed before it finished."
          : "Google sign-in failed.";
    this.settle(new DriveError(msg));
  }

  private settle(error: Error | null, token?: string): void {
    const p = this.pending;
    this.pending = null;
    if (!p) return;
    if (error) p.reject(error);
    else p.resolve(token!);
  }
}
