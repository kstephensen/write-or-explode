/**
 * Drive access tokens, and Google's browser scripts, loaded only when needed:
 * - signed in: the token comes from the Worker (POST /api/drive/token), with no Google window
 * - signed out: Google Identity Services (GIS) token model, a popup once per visit
 * - the Google Picker, to choose a Drive folder
 *
 * The token lives in memory only, until it expires or the page reloads.
 */
import { APP_ID, DRIVE_SCOPE, type DriveFolder } from "./drive";

export const GIS_SRC = "https://accounts.google.com/gsi/client";
export const GAPI_SRC = "https://apis.google.com/js/api.js";
const FOLDER_MIME = "application/vnd.google-apps.folder";

// ---------- The slice of Google's globals used here ----------

export interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  requestAccessToken(overrides?: { prompt?: string }): void;
}

interface PickerData {
  action: string;
  docs?: Array<{ id: string; name?: string }>;
}

interface PickerView {
  setSelectFolderEnabled(on: boolean): PickerView;
  setIncludeFolders(on: boolean): PickerView;
  setMimeTypes(types: string): PickerView;
  setParent(id: string): PickerView;
  setMode(mode: string): PickerView;
}

interface PickerBuilder {
  addView(view: PickerView): PickerBuilder;
  setOAuthToken(token: string): PickerBuilder;
  setDeveloperKey(key: string): PickerBuilder;
  setAppId(id: string): PickerBuilder;
  setTitle(title: string): PickerBuilder;
  setCallback(cb: (data: PickerData) => void): PickerBuilder;
  build(): { setVisible(on: boolean): void; dispose?(): void };
}

/** The parts of google.accounts.oauth2 used here: Drive's token client. */
export interface GoogleOAuth2 {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    callback: (resp: TokenResponse) => void;
    error_callback?: (err: { type: string; message?: string }) => void;
  }): TokenClient;
  hasGrantedAllScopes(resp: TokenResponse, ...scopes: string[]): boolean;
}

interface GooglePicker {
  DocsView: new (viewId: string) => PickerView;
  PickerBuilder: new () => PickerBuilder;
  ViewId: { DOCS: string };
  DocsViewMode: { LIST: string };
  Action: { PICKED: string; CANCEL: string };
}

declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GoogleOAuth2 }; picker?: GooglePicker };
    gapi?: { load(name: string, config: { callback: () => void; onerror?: () => void }): void };
  }
}

// ---------- Loading scripts ----------

const loading = new Map<string, { tag: HTMLScriptElement; done: Promise<void> }>();

/**
 * Add a script tag once and resolve when it has loaded. Safe to call from
 * anywhere, any number of times. A failed load can be retried.
 */
export function loadScript(src: string): Promise<void> {
  const known = loading.get(src);
  if (known?.tag.isConnected) return known.done;
  // A tag we didn't add (another copy of the app's code, a test) may be loading it already.
  // Callers check for the loaded API before calling this, so a tag found here hasn't finished.
  const other = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
  if (other) {
    const done = new Promise<void>((resolve, reject) => {
      other.addEventListener("load", () => resolve(), { once: true });
      other.addEventListener(
        "error",
        () => {
          loading.delete(src);
          reject(new GoogleError("load"));
        },
        { once: true },
      );
    });
    loading.set(src, { tag: other, done });
    return done;
  }
  const s = document.createElement("script");
  const done = new Promise<void>((resolve, reject) => {
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading.delete(src);
      s.remove();
      reject(new GoogleError("load"));
    };
  });
  loading.set(src, { tag: s, done });
  document.head.append(s);
  return done;
}

/** Load Google Identity Services. The Done screen calls this early (signed out), so the popup can open on the keypress. */
export function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return loadScript(GIS_SRC);
}

// ---------- Errors ----------

/**
 * connect: signed in, but Drive isn't connected (never allowed, or Google revoked it): the app
 * sends them to Google to allow it. signedOut: the session ended while saving.
 */
export type GoogleErrorKind = "load" | "closed" | "blocked" | "denied" | "scope" | "connect" | "signedOut" | "other";

export class GoogleError extends Error {
  constructor(readonly kind: GoogleErrorKind) {
    super(kind);
    this.name = "GoogleError";
  }
}

/**
 * Plain words for a sign-in problem. `saveKeys` is the Save to Drive
 * shortcut, e.g. "⌘⇧S"; `outcome` says what didn't happen.
 */
export function describeGoogleError(kind: GoogleErrorKind, saveKeys: string, outcome = "nothing was saved"): string {
  switch (kind) {
    case "load":
      return "Couldn’t reach Google. Check your connection, or download instead.";
    case "closed":
      return `Google sign-in was closed, so ${outcome}.`;
    case "blocked":
      return `Your browser blocked the Google sign-in window. Allow pop-ups for this site, or press ${saveKeys} again.`;
    case "denied":
      return `Drive access wasn’t allowed, so ${outcome}.`;
    case "scope":
      return "Drive access wasn’t allowed. Tick the Drive box when Google asks, then try again.";
    case "connect":
      return `Google Drive isn’t connected, so ${outcome}. Press ${saveKeys} to connect it.`;
    case "signedOut":
      return `You’re signed out, so ${outcome}. Press ${saveKeys} to save with a Google window.`;
    default:
      return `Google sign-in didn’t work, so ${outcome}. Try again.`;
  }
}

// ---------- Access token ----------

export interface DriveAuthOptions {
  /** The signed-in person (only whether Drive is connected matters), or null when signed out. */
  account?: () => { drive: boolean } | null;
  fetch?: typeof fetch;
}

const SERVER_TOKEN_TIMEOUT_MS = 10_000;

/**
 * A drive.file access token. Signed in, it comes from the Worker, which keeps Google's refresh
 * token: no Google window, on any device. Signed out, it's a GIS token client: call
 * requestToken() straight from a click or keypress, so its popup opens inside that user
 * gesture and popup blockers allow it.
 */
export class DriveAuth {
  private client: TokenClient | null = null;
  private token: { value: string; expiresAt: number } | null = null;
  private granted = false;
  private pending: { resolve: (t: string) => void; reject: (e: Error) => void } | null = null;
  private readonly account: () => { drive: boolean } | null;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly clientId: string,
    opts: DriveAuthOptions = {},
  ) {
    this.account = opts.account ?? (() => null);
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
  }

  /** True when a token is in hand, so saving needs no popup. */
  get hasToken(): boolean {
    return !!this.token && Date.now() < this.token.expiresAt - 60_000;
  }

  /** Forget the token (after a 401). */
  invalidate(): void {
    this.token = null;
  }

  requestToken(): Promise<string> {
    if (this.hasToken) return Promise.resolve(this.token!.value);
    const account = this.account();
    if (account) return account.drive ? this.fromServer() : Promise.reject(new GoogleError("connect"));
    this.pending?.reject(new GoogleError("closed"));
    const promise = new Promise<string>((resolve, reject) => {
      this.pending = { resolve, reject };
    });
    if (window.google?.accounts?.oauth2) {
      this.open(); // synchronous: still inside the user gesture
    } else {
      loadGis().then(
        () => (window.google?.accounts?.oauth2 ? this.open() : this.settle(new GoogleError("load"))),
        () => this.settle(new GoogleError("load")),
      );
    }
    return promise;
  }

  /** POST /api/drive/token. 409: Drive isn't connected. 401: the session ended. */
  private async fromServer(): Promise<string> {
    let res: Response;
    try {
      res = await this.fetchImpl("/api/drive/token", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(SERVER_TOKEN_TIMEOUT_MS),
      });
    } catch {
      throw new GoogleError("load");
    }
    if (res.status === 409) throw new GoogleError("connect");
    if (res.status === 401) throw new GoogleError("signedOut");
    const body = (await res.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown } | null;
    if (!res.ok || typeof body?.access_token !== "string") throw new GoogleError("load");
    const ttl = Number(body.expires_in ?? 3600) * 1000;
    this.token = { value: body.access_token, expiresAt: Date.now() + (Number.isFinite(ttl) && ttl > 0 ? ttl : 3_600_000) };
    return body.access_token;
  }

  private open(): void {
    try {
      this.client ??= window.google!.accounts!.oauth2!.initTokenClient({
        client_id: this.clientId,
        scope: DRIVE_SCOPE,
        callback: (resp) => this.onToken(resp),
        error_callback: (err) => this.settle(new GoogleError(err.type === "popup_failed_to_open" ? "blocked" : err.type === "popup_closed" ? "closed" : "other")),
      });
      // After the first consent, don't ask again this visit.
      this.client.requestAccessToken(this.granted ? { prompt: "" } : undefined);
    } catch {
      this.settle(new GoogleError("other"));
    }
  }

  private onToken(resp: TokenResponse): void {
    if (resp.error || !resp.access_token) {
      this.settle(new GoogleError(resp.error === "access_denied" ? "denied" : "other"));
      return;
    }
    if (!window.google!.accounts!.oauth2!.hasGrantedAllScopes(resp, DRIVE_SCOPE)) {
      this.settle(new GoogleError("scope"));
      return;
    }
    const ttl = Number(resp.expires_in ?? 3600) * 1000;
    this.token = { value: resp.access_token, expiresAt: Date.now() + (Number.isFinite(ttl) ? ttl : 3_600_000) };
    this.granted = true;
    this.settle(null, resp.access_token);
  }

  private settle(error: Error | null, token?: string): void {
    const p = this.pending;
    this.pending = null;
    if (!p) return;
    if (error) p.reject(error);
    else p.resolve(token!);
  }
}

// ---------- Folder picker ----------

/** The Picker's API key, from the build. Empty means Choose folder is hidden. */
export function pickerKey(): string {
  return (import.meta.env.VITE_GOOGLE_PICKER_API_KEY ?? "").trim();
}

async function loadPicker(): Promise<GooglePicker> {
  if (!window.google?.picker) {
    await loadScript(GAPI_SRC);
    await new Promise<void>((resolve, reject) =>
      window.gapi!.load("picker", { callback: resolve, onerror: () => reject(new GoogleError("load")) }),
    );
  }
  return window.google!.picker!;
}

/** Show the Google Picker, limited to folders. Resolves with the folder, or null if cancelled. */
export async function pickFolder(token: string): Promise<DriveFolder | null> {
  const p = await loadPicker();
  // Starts in My Drive and opens folders like Drive does, instead of one flat list of every folder.
  // A list, not thumbnails: drive.file doesn't allow thumbnails.
  const view = new p.DocsView(p.ViewId.DOCS)
    .setParent("root")
    .setIncludeFolders(true)
    .setSelectFolderEnabled(true)
    .setMimeTypes(FOLDER_MIME)
    .setMode(p.DocsViewMode.LIST);
  return new Promise((resolve) => {
    const picker = new p.PickerBuilder()
      .addView(view)
      .setOAuthToken(token)
      .setDeveloperKey(pickerKey())
      .setAppId(APP_ID)
      .setTitle("Choose a folder for your drafts")
      .setCallback((data) => {
        if (data.action === p.Action.PICKED) {
          const d = data.docs?.[0];
          resolve(d?.id ? { id: d.id, name: d.name || "your folder" } : null);
          picker.dispose?.();
        } else if (data.action === p.Action.CANCEL) {
          resolve(null);
          picker.dispose?.();
        }
      })
      .build();
    picker.setVisible(true);
  });
}
