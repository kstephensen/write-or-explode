/**
 * Optional Google sign-in: the account spot in the start page's bottom bar.
 *
 * It stays hidden (and nothing is fetched) unless the page is on an origin registered with
 * Google and the API answers. So file://, offline, `vite dev` without the Worker, the Pi and
 * branch previews all look exactly as before.
 */
import { AUTH_RESULTS, AUTH_START_PATH, DRIVE_RESULTS, SIGN_IN_ORIGINS, type AuthResult, type DriveResult } from "../../shared/google";

export interface AccountUser {
  name: string | null;
  email: string;
  picture: string | null;
  /** Stable, opaque account tag from the API. Synced stats on this device are keyed by it. */
  tag: string;
  /** Drive is connected: Save to Drive gets its access from the Worker, with no Google window. */
  drive: boolean;
}

export type MeResult = { status: "signedIn"; user: AccountUser } | { status: "signedOut" } | { status: "unavailable" };

type Fetch = typeof fetch;

const ME_TIMEOUT_MS = 5000;

/** Sign-in only works on origins registered with Google. In `vite dev`, any localhost port is let through for testing. */
export function accountsAvailable(loc: Pick<Location, "protocol" | "origin" | "hostname">, dev = false): boolean {
  if (loc.protocol !== "https:" && loc.protocol !== "http:") return false;
  if (SIGN_IN_ORIGINS.includes(loc.origin)) return true;
  return dev && loc.protocol === "http:" && loc.hostname === "localhost";
}

export function parseUser(value: unknown): AccountUser | null {
  const u = (value as { user?: unknown } | null)?.user as Record<string, unknown> | undefined;
  if (!u || typeof u !== "object" || typeof u.email !== "string") return null;
  if (typeof u.tag !== "string" || !/^[0-9a-f]{16}$/.test(u.tag)) return null;
  return {
    email: u.email,
    name: typeof u.name === "string" && u.name.trim() ? u.name : null,
    picture: typeof u.picture === "string" && u.picture.startsWith("https://") ? u.picture : null,
    tag: u.tag,
    drive: u.drive === true,
  };
}

/**
 * Where Sign in goes: a full-page trip to Google and back, through the Worker. `drive` is
 * "connect Drive" from Save to Drive. The Worker only ever returns to this origin.
 */
export function signInUrl(origin: string, opts: { drive?: boolean } = {}): string {
  const q = new URLSearchParams({ return: origin });
  if (opts.drive) q.set("drive", "1");
  return `${AUTH_START_PATH}?${q}`;
}

export interface AuthReturn {
  auth: AuthResult | null;
  drive: DriveResult | null;
}

/**
 * Read ?auth= and ?drive= from the URL the Worker sent us back to, and remove them (keeping any
 * other parameters), so a reload doesn't show the message again.
 */
export function readAuthReturn(loc: Pick<Location, "href"> = location, hist: Pick<History, "replaceState" | "state"> = history): AuthReturn {
  const url = new URL(loc.href);
  const auth = url.searchParams.get("auth");
  const drive = url.searchParams.get("drive");
  const result: AuthReturn = {
    auth: AUTH_RESULTS.includes(auth as AuthResult) ? (auth as AuthResult) : null,
    drive: DRIVE_RESULTS.includes(drive as DriveResult) ? (drive as DriveResult) : null,
  };
  if (auth !== null || drive !== null) {
    url.searchParams.delete("auth");
    url.searchParams.delete("drive");
    try {
      hist.replaceState(hist.state, "", url.pathname + url.search + url.hash);
    } catch {
      // file:// or a sandbox: leave the URL alone
    }
  }
  return result;
}

let authReturn: AuthReturn | null = null;

/** What the Worker sent us back with, read once per page load. */
export function authReturned(): AuthReturn {
  return (authReturn ??= readAuthReturn());
}

async function readJson(res: Response): Promise<unknown> {
  if (!(res.headers.get("Content-Type") ?? "").includes("application/json")) return undefined;
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

/** GET /api/me. Anything that isn't a clear answer from our API counts as "unavailable". */
export async function fetchMe(fetchImpl: Fetch = fetch, timeoutMs = ME_TIMEOUT_MS): Promise<MeResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl("/api/me", { credentials: "same-origin", headers: { Accept: "application/json" }, signal: ctrl.signal });
    const body = await readJson(res);
    if (res.status === 200) {
      const user = parseUser(body);
      return user ? { status: "signedIn", user } : { status: "unavailable" };
    }
    if (res.status === 401 && (body as { error?: unknown } | undefined)?.error === "signed_out") return { status: "signedOut" };
    return { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

async function send(method: "DELETE", path: string, fetchImpl: Fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(path, { method, credentials: "same-origin", headers: { Accept: "application/json" } });
    return res.ok;
  } catch {
    return false;
  }
}

// ---------- Who's signed in, for other features (stats sync) ----------

let user: AccountUser | null = null;
const listeners = new Set<(u: AccountUser | null) => void>();

/** The signed-in person, or null (signed out, or accounts unavailable here). */
export function currentUser(): AccountUser | null {
  return user;
}

/** Called whenever someone signs in or out (or deletes their account). Returns an unsubscribe function. */
export function onAccountChange(cb: (u: AccountUser | null) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function setUser(u: AccountUser | null): void {
  const changed = (u?.tag ?? null) !== (user?.tag ?? null);
  user = u;
  // Only a different person (or none) is a change: a new copy of the same account isn't.
  if (changed) listeners.forEach((cb) => cb(u));
}

let rerender: (() => void) | null = null;

/** Drive is (dis)connected for the signed-in person, e.g. after the Worker answers 409. */
export function setDriveConnected(drive: boolean): void {
  if (!user || user.drive === drive) return;
  user = { ...user, drive };
  rerender?.();
}

let recheck: (() => Promise<void>) | null = null;

let menuNote: (() => string | null) | null = null;
let refreshNote: (() => void) | null = null;

/** A quiet line under "Signed in as …" in the account menu (stats sync status), or null for none. */
export function setAccountMenuNote(text: () => string | null): void {
  menuNote = text;
  refreshNote?.();
}

/** Update the menu's note if it's showing, e.g. when sync finishes while the menu is open. */
export function refreshAccountMenuNote(): void {
  refreshNote?.();
}

/**
 * Ask /api/me again and show the answer. Stats sync calls this when the API says the session
 * has ended (401) in the middle of a sync. Does nothing before the account spot is set up.
 */
export function recheckAccount(): Promise<void> {
  return recheck ? recheck() : Promise.resolve();
}

// ---------- The account spot ----------

export interface AccountOptions {
  fetch?: Fetch;
  location?: Pick<Location, "protocol" | "origin" | "hostname">;
  dev?: boolean;
  /** How Sign in leaves for Google. Default: location.assign. */
  navigate?: (url: string) => void;
  /** What the Worker sent us back with. Default: read from the URL once. */
  authReturn?: AuthReturn;
}

/** What ?auth= says when sign-in didn't work. Cancelling on Google's screen says nothing. */
const SIGN_IN_ERRORS: Record<AuthResult, string | null> = {
  denied: null,
  failed: "Couldn't sign in. Try again.",
  unverified: "That Google account's email isn't verified.",
  unavailable: "Couldn't reach Google. Try again.",
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

function firstName(u: AccountUser): string {
  return u.name?.trim().split(/\s+/)[0] || u.email.split("@")[0];
}

function avatar(u: AccountUser): HTMLElement {
  const initial = el("span", { className: "account-avatar account-initial", textContent: firstName(u).charAt(0).toUpperCase() });
  initial.setAttribute("aria-hidden", "true");
  if (!u.picture) return initial;
  const img = el("img", { className: "account-avatar", src: u.picture, alt: "", width: 20, height: 20, referrerPolicy: "no-referrer" });
  img.addEventListener("error", () => img.replaceWith(initial), { once: true });
  return img;
}

/** Set up the account spot in `root`. Resolves once it has settled on what to show. */
export async function initAccount(root: HTMLElement, opts: AccountOptions = {}): Promise<void> {
  const fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
  const loc = opts.location ?? location;
  const dev = opts.dev ?? import.meta.env.DEV;
  const navigate = opts.navigate ?? ((url: string) => location.assign(url));

  root.hidden = true;
  if (!accountsAvailable(loc, dev)) return;
  const returned = opts.authReturn ?? authReturned();
  let pendingError = returned.auth ? SIGN_IN_ERRORS[returned.auth] : null;

  const hide = () => {
    root.hidden = true;
    root.replaceChildren();
  };

  const showNote = (text: string) => {
    root.replaceChildren(el("span", { className: "account-note", textContent: text }));
    root.hidden = false;
  };

  /**
   * A plain "Sign in" button, with a message before it if there is one. It's a full-page trip
   * to Google and back: nothing loads from Google until you press it.
   */
  function showSignedOut(message?: string): void {
    setUser(null);
    rerender = null;
    const button = el("button", { type: "button", className: "cmd account-signin", textContent: "Sign in", title: "Sign in with Google" });
    button.addEventListener("click", () => {
      button.disabled = true;
      navigate(signInUrl(loc.origin));
    });
    const note = message ? el("span", { className: "account-note account-error", textContent: message }) : null;
    if (note) note.setAttribute("role", "status");
    root.replaceChildren(...(note ? [note] : []), button);
    root.hidden = false;
  }

  function showSignedIn(u: AccountUser): void {
    setUser(u);
    const toggle = el("button", { type: "button", className: "cmd account-button", title: `Signed in as ${u.email}` }, avatar(u), el("span", { textContent: firstName(u) }));
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", "account-menu");
    const menu = el("div", { id: "account-menu", className: "account-menu", hidden: true });

    const status = el("p", { className: "account-status" });
    status.setAttribute("role", "status");

    const signOutBtn = el("button", { type: "button", className: "cmd", textContent: "Sign out" });
    const disconnectBtn = el("button", { type: "button", className: "cmd", textContent: "Disconnect Google Drive" });
    const deleteBtn = el("button", { type: "button", className: "cmd account-danger", textContent: "Delete account…" });

    const note = el("p", { className: "account-sync" });
    note.setAttribute("aria-live", "polite");
    const updateNote = () => {
      const text = menuNote?.() ?? null;
      note.textContent = text ?? "";
      note.hidden = !text;
    };
    refreshNote = updateNote;

    const showMain = (message = "") => {
      status.textContent = message;
      updateNote();
      const drive = currentUser()?.drive ? [disconnectBtn] : [];
      menu.replaceChildren(el("p", { className: "account-email" }, "Signed in as ", el("strong", { textContent: u.email })), note, signOutBtn, ...drive, deleteBtn, status);
    };
    rerender = () => {
      if (!menu.hidden) showMain(status.textContent ?? "");
    };

    const showConfirm = () => {
      const yes = el("button", { type: "button", className: "cmd account-danger", textContent: "Delete account" });
      const no = el("button", { type: "button", className: "cmd", textContent: "Cancel" });
      status.textContent = "";
      menu.replaceChildren(
        el("p", { className: "account-confirm-title" }, el("strong", { textContent: "Delete your account?" })),
        el("p", { className: "account-confirm-text", textContent: "This removes your account, and its access to your Google Drive, from writeorexplode.com. Drafts and stats on this device stay." }),
        el("div", { className: "account-actions" }, yes, no),
        status,
      );
      no.addEventListener("click", () => {
        showMain();
        deleteBtn.focus();
      });
      yes.addEventListener("click", async () => {
        yes.disabled = no.disabled = true;
        if (await send("DELETE", "/api/me", fetchImpl)) {
          close();
          showNote("Account deleted.");
          setUser(null);
          window.setTimeout(() => showSignedOut(), 3000);
        } else {
          yes.disabled = no.disabled = false;
          status.textContent = "Couldn't delete your account. Try again.";
        }
      });
      no.focus();
    };

    const open = (focusFirst: boolean) => {
      showMain();
      menu.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      document.addEventListener("pointerdown", onOutside, true);
      document.addEventListener("keydown", onEscape, true);
      if (focusFirst) signOutBtn.focus();
    };
    const close = () => {
      menu.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      document.removeEventListener("pointerdown", onOutside, true);
      document.removeEventListener("keydown", onEscape, true);
    };
    const onOutside = (e: Event) => {
      if (!root.contains(e.target as Node)) close();
    };
    // On the document, not the menu: Safari doesn't focus a clicked button, so keys go to <body>.
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (root.closest("[hidden], [inert]")) return close(); // writing began and the page around it is gone: let Esc through
      e.preventDefault();
      e.stopPropagation();
      close();
      toggle.focus();
    };

    toggle.addEventListener("click", (e) => (menu.hidden ? open(e.detail === 0) : close()));
    signOutBtn.addEventListener("click", async () => {
      signOutBtn.disabled = true;
      if (await send("DELETE", "/api/session", fetchImpl)) {
        close();
        showSignedOut();
      } else {
        signOutBtn.disabled = false;
        status.textContent = "Couldn't sign out. Try again.";
      }
    });
    disconnectBtn.addEventListener("click", async () => {
      disconnectBtn.disabled = true;
      const ok = await send("DELETE", "/api/drive", fetchImpl);
      disconnectBtn.disabled = false;
      if (ok) {
        setDriveConnected(false);
        showMain("Google Drive disconnected.");
        signOutBtn.focus();
      } else {
        status.textContent = "Couldn't disconnect Google Drive. Try again.";
      }
    });
    deleteBtn.addEventListener("click", showConfirm);

    root.replaceChildren(toggle, menu);
    root.hidden = false;
  }

  async function check(): Promise<void> {
    const me = await fetchMe(fetchImpl);
    if (me.status === "signedIn") showSignedIn(me.user);
    else if (me.status === "signedOut") {
      showSignedOut(pendingError ?? undefined);
      pendingError = null;
    } else {
      setUser(null);
      hide();
    }
  }
  recheck = check;
  // Back from Google's page with the browser's Back button: this page comes back from the
  // back/forward cache with Sign in still disabled. Ask again.
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) void check();
  });
  await check();
}
