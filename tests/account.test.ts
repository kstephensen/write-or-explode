import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  accountsAvailable,
  currentUser,
  fetchMe,
  initAccount,
  onAccountChange,
  parseUser,
  readAuthReturn,
  recheckAccount,
  refreshAccountMenuNote,
  setAccountMenuNote,
  setDriveConnected,
  signInUrl,
  type AccountUser,
} from "../src/account/account";
import { API_TIMEOUT_MS } from "../src/lib/api";

const loc = (url: string) => {
  const u = new URL(url);
  return { protocol: u.protocol, origin: u.origin, hostname: u.hostname };
};

const ada: AccountUser = { name: "Ada Lovelace", email: "ada@example.com", picture: "https://lh3.googleusercontent.com/a/ada", tag: "0123456789abcdef", drive: true };

function reply(status: number, body?: unknown, type = "application/json"): Response {
  return new Response(body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": type },
  });
}

describe("accountsAvailable", () => {
  it("allows the live site and the localhost origins registered with Google", () => {
    for (const url of ["https://writeorexplode.com/", "https://www.writeorexplode.com/?fullscreen=1", "http://localhost/", "http://localhost:5173/", "http://localhost:8787/"]) {
      expect(accountsAvailable(loc(url)), url).toBe(true);
    }
  });

  it("refuses file://, branch previews and other hosts", () => {
    for (const url of ["file:///Users/me/dist/index.html", "https://abc123-write-or-explode.kasen.workers.dev/", "http://localhost:5174/", "http://127.0.0.1:5173/", "https://example.com/"]) {
      expect(accountsAvailable(loc(url)), url).toBe(false);
    }
  });

  it("lets any localhost port through in vite dev, for tests", () => {
    expect(accountsAvailable(loc("http://localhost:5174/"), true)).toBe(true);
    expect(accountsAvailable(loc("file:///x/index.html"), true)).toBe(false);
  });
});

describe("parseUser", () => {
  it("reads the API's user", () => {
    expect(parseUser({ user: ada })).toEqual(ada);
    expect(parseUser({ user: { email: "x@y.z", name: "", picture: "http://insecure", tag: "fedcba9876543210" } })).toEqual({
      email: "x@y.z",
      name: null,
      picture: null,
      tag: "fedcba9876543210",
      drive: false,
    });
  });
  it("rejects anything else", () => {
    for (const v of [undefined, null, "<html>", {}, { user: null }, { user: { name: "No email" } }, { user: { ...ada, tag: undefined } }, { user: { ...ada, tag: "1234567890" } }, { user: { ...ada, tag: "0123456789ABCDEF" } }]) expect(parseUser(v)).toBeNull();
  });
});

describe("signInUrl and readAuthReturn", () => {
  it("goes to the Worker with where to come back to", () => {
    expect(signInUrl("https://writeorexplode.com")).toBe("/api/auth/google?return=https%3A%2F%2Fwriteorexplode.com");
    expect(signInUrl("http://localhost:5173", { drive: true })).toBe("/api/auth/google?return=http%3A%2F%2Flocalhost%3A5173&drive=1");
  });

  it("reads ?auth= and ?drive= and takes them out of the URL, keeping the rest", () => {
    const replaceState = vi.fn();
    const hist = { replaceState, state: null };
    expect(readAuthReturn({ href: "https://writeorexplode.com/?fullscreen=1&auth=unverified#x" }, hist)).toEqual({ auth: "unverified", drive: null });
    expect(replaceState).toHaveBeenCalledWith(null, "", "/?fullscreen=1#x");
    expect(readAuthReturn({ href: "https://writeorexplode.com/?drive=connected" }, hist)).toEqual({ auth: null, drive: "connected" });
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/");
  });

  it("ignores values it doesn't know, and leaves a clean URL alone", () => {
    const replaceState = vi.fn();
    expect(readAuthReturn({ href: "https://writeorexplode.com/?auth=<script>&drive=yes" }, { replaceState, state: null })).toEqual({ auth: null, drive: null });
    replaceState.mockClear();
    readAuthReturn({ href: "https://writeorexplode.com/?fullscreen=1" }, { replaceState, state: null });
    expect(replaceState).not.toHaveBeenCalled();
  });
});

describe("fetchMe", () => {
  it("is signedIn on 200 with a user, signedOut on our 401", async () => {
    expect(await fetchMe(async () => reply(200, { user: ada }))).toEqual({ status: "signedIn", user: ada });
    expect(await fetchMe(async () => reply(401, { error: "signed_out" }))).toEqual({ status: "signedOut" });
  });

  it("is unavailable for anything that isn't clearly our API", async () => {
    const cases: (() => Promise<Response>)[] = [
      async () => reply(404, "Not found", "text/plain"),
      async () => reply(200, "<!doctype html><title>Write or Explode</title>", "text/html"), // dev server SPA fallback
      async () => reply(503, { error: "unavailable" }),
      async () => reply(401, "Unauthorized", "text/plain"),
      async () => reply(500, "{broken", "application/json"),
      async () => {
        throw new TypeError("Failed to fetch");
      },
    ];
    for (const f of cases) expect(await fetchMe(f)).toEqual({ status: "unavailable" });
  });

  it("gives up after the timeout", async () => {
    const hang = (_: unknown, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    expect(await fetchMe(hang as typeof fetch, 10)).toEqual({ status: "unavailable" });
  });
});

describe("the account spot", () => {
  const PROD = loc("https://writeorexplode.com/");
  const NONE = { auth: null, drive: null };
  let root: HTMLElement;
  const navigate = vi.fn();

  beforeEach(() => {
    document.body.innerHTML = '<div id="account"></div>';
    root = document.getElementById("account")!;
    navigate.mockClear();
  });

  const settle = () => new Promise((r) => setTimeout(r, 0));
  const signInButton = () => root.querySelector<HTMLButtonElement>(".account-signin")!;
  const signedOut = async () => reply(401, { error: "signed_out" });
  const opts = (fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>, over = {}) => ({
    fetch: fetch as typeof globalThis.fetch,
    location: PROD,
    navigate,
    authReturn: NONE,
    ...over,
  });

  it("stays hidden, fetching nothing, where sign-in can't work", async () => {
    const f = vi.fn();
    await initAccount(root, opts(f, { location: loc("file:///dist/index.html"), dev: false }));
    expect(root.hidden).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });

  it("stays hidden when the API isn't there", async () => {
    await initAccount(root, opts(async () => reply(404, "Not found", "text/plain")));
    expect(root.hidden).toBe(true);
  });

  it("Sign in is a full-page trip to Google through the Worker, loading nothing from Google here", async () => {
    await initAccount(root, opts(signedOut));
    expect(root.hidden).toBe(false);
    expect(signInButton().textContent).toBe("Sign in");
    signInButton().click();
    expect(navigate).toHaveBeenCalledWith("/api/auth/google?return=https%3A%2F%2Fwriteorexplode.com");
    expect(signInButton().disabled).toBe(true); // no double trips
    expect(document.querySelector("script")).toBeNull();
  });

  it("says why, back from Google, when sign-in didn't work", async () => {
    const cases = [
      ["failed", "Couldn't sign in. Try again."],
      ["unverified", "That Google account's email isn't verified."],
      ["unavailable", "Couldn't reach Google. Try again."],
    ] as const;
    for (const [auth, text] of cases) {
      await initAccount(root, opts(signedOut, { authReturn: { auth, drive: null } }));
      expect(root.querySelector(".account-error")!.textContent, auth).toBe(text);
      expect(signInButton().disabled).toBe(false);
    }
  });

  it("says nothing when they cancelled on Google's screen, and only shows a message once", async () => {
    await initAccount(root, opts(signedOut, { authReturn: { auth: "denied", drive: null } }));
    expect(root.querySelector(".account-error")).toBeNull();
    await initAccount(root, opts(signedOut, { authReturn: { auth: "failed", drive: null } }));
    await recheckAccount();
    expect(root.querySelector(".account-error")).toBeNull();
  });

  it("shows the person when signed in", async () => {
    const changes: (AccountUser | null)[] = [];
    const off = onAccountChange((u) => changes.push(u));
    await initAccount(root, opts(async () => reply(200, { user: { ...ada, picture: null } })));
    const button = root.querySelector(".account-button")!;
    expect(button.textContent).toBe("AAda"); // initial avatar + first name
    expect(button.getAttribute("title")).toBe("Signed in as ada@example.com");
    expect(currentUser()).toMatchObject({ tag: ada.tag, drive: true });
    expect(changes.at(-1)).toMatchObject({ tag: ada.tag });
    off();
  });

  it("tells listeners only when the person changes, not when the same account is fetched again", async () => {
    await initAccount(root, opts(async () => reply(200, { user: ada })));
    const changes: (AccountUser | null)[] = [];
    const off = onAccountChange((u) => changes.push(u));
    await recheckAccount();
    setDriveConnected(false);
    expect(changes).toEqual([]);
    expect(currentUser()!.drive).toBe(false);
    off();
  });

  it("Disconnect Google Drive shows only while it's connected, and disconnects", async () => {
    const calls: string[] = [];
    await initAccount(
      root,
      opts(async (input, init) => {
        calls.push(`${init?.method ?? "GET"} ${String(input)}`);
        return String(input) === "/api/me" ? reply(200, { user: ada }) : new Response(null, { status: 204 });
      }),
    );
    (root.querySelector(".account-button") as HTMLButtonElement).click();
    const disconnect = [...root.querySelectorAll("button")].find((b) => b.textContent === "Disconnect Google Drive")!;
    expect(disconnect).toBeDefined();
    disconnect.click();
    await settle();
    expect(calls).toContain("DELETE /api/drive");
    expect(currentUser()!.drive).toBe(false);
    expect(root.querySelector(".account-status")!.textContent).toBe("Google Drive disconnected.");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Disconnect Google Drive")).toBe(false);
  });

  it("hides Disconnect Google Drive when Drive isn't connected", async () => {
    await initAccount(root, opts(async () => reply(200, { user: { ...ada, drive: false } })));
    (root.querySelector(".account-button") as HTMLButtonElement).click();
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Disconnect Google Drive")).toBe(false);
  });

  it("shows the sync note in the menu, and updates it while open", async () => {
    let text: string | null = null;
    setAccountMenuNote(() => text);
    await initAccount(root, opts(async () => reply(200, { user: ada })));
    (root.querySelector(".account-button") as HTMLButtonElement).click();
    const note = root.querySelector<HTMLElement>(".account-sync")!;
    expect(note.hidden).toBe(true);
    text = "Stats synced";
    refreshAccountMenuNote();
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe("Stats synced");
    setAccountMenuNote(() => null);
  });

  it("recheckAccount shows Sign in again once the session has ended", async () => {
    let signedIn = true;
    await initAccount(root, opts(async () => (signedIn ? reply(200, { user: ada }) : reply(401, { error: "signed_out" }))));
    expect(currentUser()).toMatchObject({ tag: ada.tag });
    signedIn = false;
    await recheckAccount();
    expect(currentUser()).toBeNull();
    expect(signInButton().textContent).toBe("Sign in");
  });
  it("Sign out gives up after the API timeout and says so, instead of hanging", async () => {
    await initAccount(
      root,
      opts(async (input, init) => {
        if (String(input) === "/api/me") return reply(200, { user: ada });
        // Never answers: only the timeout's abort ends it, as with a real fetch.
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
      }),
    );
    vi.useFakeTimers();
    try {
      (root.querySelector(".account-button") as HTMLButtonElement).click();
      const signOut = [...root.querySelectorAll("button")].find((b) => b.textContent === "Sign out")!;
      signOut.click();
      await vi.advanceTimersByTimeAsync(API_TIMEOUT_MS - 1);
      expect(signOut.disabled).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(signOut.disabled).toBe(false);
      expect(root.querySelector(".account-status")!.textContent).toBe("Couldn't sign out. Try again.");
      expect(currentUser()).toMatchObject({ tag: ada.tag });
    } finally {
      vi.useRealTimers();
    }
  });
});
