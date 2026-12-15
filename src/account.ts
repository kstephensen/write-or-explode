/**
 * Optional Google sign-in: the account spot in the start page's bottom bar.
 *
 * It stays hidden (and nothing is fetched) unless the page is on an origin registered with
 * Google and the API answers. So file://, offline, `vite dev` without the Worker, the Pi and
 * branch previews all look exactly as before.
 */
import { GOOGLE_CLIENT_ID, SIGN_IN_ORIGINS } from "../shared/google";
import { loadGis, type GisId } from "./gis";

export interface AccountUser {
  name: string | null;
  email: string;
  picture: string | null;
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
  return {
    email: u.email,
    name: typeof u.name === "string" && u.name.trim() ? u.name : null,
    picture: typeof u.picture === "string" && u.picture.startsWith("https://") ? u.picture : null,
  };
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

export type SignInResult = { ok: true; user: AccountUser } | { ok: false; error: string };

export async function postSession(credential: string, fetchImpl: Fetch = fetch): Promise<SignInResult> {
  try {
    const res = await fetchImpl("/api/session", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ credential }),
    });
    const body = await readJson(res);
    const user = res.ok ? parseUser(body) : null;
    if (user) return { ok: true, user };
    const code = (body as { error?: unknown } | undefined)?.error;
    return { ok: false, error: typeof code === "string" ? code : "failed" };
  } catch {
    return { ok: false, error: "network" };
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
  if (u === user) return;
  user = u;
  listeners.forEach((cb) => cb(u));
}

// ---------- The account spot ----------

export interface AccountOptions {
  fetch?: Fetch;
  loadGis?: () => Promise<GisId>;
  location?: Pick<Location, "protocol" | "origin" | "hostname">;
  dev?: boolean;
}

const SIGN_IN_ERRORS: Record<string, string> = {
  email_unverified: "That Google account's email isn't verified.",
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
  const getGis = opts.loadGis ?? (() => loadGis());
  const loc = opts.location ?? location;
  const dev = opts.dev ?? import.meta.env.DEV;

  root.hidden = true;
  if (!accountsAvailable(loc, dev)) return;

  let gis: GisId | null = null;

  const hide = () => {
    root.hidden = true;
    root.replaceChildren();
  };

  const showNote = (text: string) => {
    root.replaceChildren(el("span", { className: "account-note", textContent: text }));
    root.hidden = false;
  };

  async function showSignedOut(message?: string): Promise<void> {
    setUser(null);
    if (!gis) {
      try {
        gis = await getGis();
        gis.initialize({ client_id: GOOGLE_CLIENT_ID, callback: (r) => void finishSignIn(r.credential), auto_select: false, context: "signin", ux_mode: "popup" });
      } catch {
        gis = null;
        hide(); // Google's library didn't load (offline, blocked): no sign-in, nothing else changes.
        return;
      }
    }
    const button = el("div", { className: "account-google" });
    const note = message ? el("span", { className: "account-note account-error", textContent: message }) : null;
    if (note) note.setAttribute("role", "status");
    root.replaceChildren(...(note ? [note] : []), button);
    root.hidden = false;
    gis.renderButton(button, { type: "standard", theme: "filled_black", size: "small", text: "signin_with", shape: "pill", logo_alignment: "left" });
  }

  async function finishSignIn(credential: string): Promise<void> {
    showNote("Signing in…");
    const result = await postSession(credential, fetchImpl);
    if (result.ok) showSignedIn(result.user);
    else await showSignedOut(SIGN_IN_ERRORS[result.error] ?? "Couldn't sign in. Try again.");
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
    const deleteBtn = el("button", { type: "button", className: "cmd account-danger", textContent: "Delete account…" });

    const showMain = () => {
      status.textContent = "";
      menu.replaceChildren(el("p", { className: "account-email" }, "Signed in as ", el("strong", { textContent: u.email })), signOutBtn, deleteBtn, status);
    };

    const showConfirm = () => {
      const yes = el("button", { type: "button", className: "cmd account-danger", textContent: "Delete account" });
      const no = el("button", { type: "button", className: "cmd", textContent: "Cancel" });
      status.textContent = "";
      menu.replaceChildren(
        el("p", { className: "account-confirm-title" }, el("strong", { textContent: "Delete your account?" })),
        el("p", { className: "account-confirm-text", textContent: "This removes your account from writeorexplode.com. Drafts and stats on this device stay." }),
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
          window.setTimeout(() => void showSignedOut(), 3000);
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
      if (root.closest("[hidden]")) return close(); // the start page is gone (writing began): let Esc through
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
        await showSignedOut();
      } else {
        signOutBtn.disabled = false;
        status.textContent = "Couldn't sign out. Try again.";
      }
    });
    deleteBtn.addEventListener("click", showConfirm);

    root.replaceChildren(toggle, menu);
    root.hidden = false;
  }

  const me = await fetchMe(fetchImpl);
  if (me.status === "signedIn") showSignedIn(me.user);
  else if (me.status === "signedOut") await showSignedOut();
  else hide();
}
