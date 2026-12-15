import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountsAvailable, currentUser, fetchMe, initAccount, onAccountChange, parseUser, recheckAccount, refreshAccountMenuNote, setAccountMenuNote, type AccountUser } from "../src/account";
import type { GoogleOAuth2 } from "../src/google";

const loc = (url: string) => {
  const u = new URL(url);
  return { protocol: u.protocol, origin: u.origin, hostname: u.hostname };
};

const ada: AccountUser = { name: "Ada Lovelace", email: "ada@example.com", picture: "https://lh3.googleusercontent.com/a/ada", tag: "0123456789abcdef" };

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
    });
  });
  it("rejects anything else", () => {
    for (const v of [undefined, null, "<html>", {}, { user: null }, { user: { name: "No email" } }, { user: { ...ada, tag: undefined } }, { user: { ...ada, tag: "1234567890" } }, { user: { ...ada, tag: "0123456789ABCDEF" } }]) expect(parseUser(v)).toBeNull();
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
  let root: HTMLElement;
  type CodeConfig = Parameters<GoogleOAuth2["initCodeClient"]>[0];
  let codeConfig: CodeConfig | null;
  /** What Google's popup "does" when requestCode is called. */
  let popup: (cfg: CodeConfig) => void;
  const google = {
    initCodeClient: (cfg: CodeConfig) => {
      codeConfig = cfg;
      return { requestCode: () => popup(cfg) };
    },
  } as unknown as GoogleOAuth2;
  const loadGoogle = vi.fn(async () => google);

  beforeEach(() => {
    document.body.innerHTML = '<div id="account"></div>';
    root = document.getElementById("account")!;
    codeConfig = null;
    popup = (cfg) => cfg.callback({ code: "one-time-code" });
    loadGoogle.mockClear();
  });

  const settle = () => new Promise((r) => setTimeout(r, 0));
  const signInButton = () => root.querySelector<HTMLButtonElement>(".account-signin")!;
  const signedOutApi = (session: () => Response) => {
    const calls: [string, RequestInit | undefined][] = [];
    const f = async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push([String(input), init]);
      return String(input) === "/api/me" ? reply(401, { error: "signed_out" }) : session();
    };
    return { f: f as typeof fetch, calls };
  };

  it("stays hidden, fetching nothing, where sign-in can't work", async () => {
    const f = vi.fn();
    await initAccount(root, { fetch: f, loadGoogle, location: loc("file:///dist/index.html"), dev: false });
    expect(root.hidden).toBe(true);
    expect(f).not.toHaveBeenCalled();
    expect(loadGoogle).not.toHaveBeenCalled();
  });

  it("stays hidden when the API isn't there", async () => {
    await initAccount(root, { fetch: async () => reply(404, "Not found", "text/plain"), loadGoogle, location: PROD });
    expect(root.hidden).toBe(true);
  });

  it("shows a plain Sign in button when signed out, without loading Google", async () => {
    await initAccount(root, { fetch: signedOutApi(() => reply(500)).f, loadGoogle, location: PROD });
    expect(root.hidden).toBe(false);
    expect(signInButton().textContent).toBe("Sign in");
    expect(loadGoogle).not.toHaveBeenCalled();
    signInButton().dispatchEvent(new Event("pointerenter"));
    expect(loadGoogle).toHaveBeenCalledTimes(1); // reaching for it loads Google, once
    signInButton().dispatchEvent(new Event("focus"));
    expect(loadGoogle).toHaveBeenCalledTimes(1);
  });

  it("opens Google's popup for just who you are, and signs in with the code", async () => {
    const { f, calls } = signedOutApi(() => reply(200, { user: ada }));
    const changes: (AccountUser | null)[] = [];
    const off = onAccountChange((u) => changes.push(u));
    await initAccount(root, { fetch: f, loadGoogle, location: PROD });

    signInButton().click();
    await settle();
    await settle();
    expect(codeConfig).toMatchObject({
      client_id: expect.stringContaining(".apps.googleusercontent.com"),
      scope: "openid email profile",
      ux_mode: "popup",
    });
    const [url, init] = calls[1];
    expect(url).toBe("/api/session");
    expect(init).toMatchObject({ method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" } });
    expect(JSON.parse(String(init!.body))).toEqual({ code: "one-time-code" });
    expect(root.querySelector(".account-button")!.textContent).toBe("Ada");
    expect(currentUser()).toEqual(ada);
    expect(changes.at(-1)).toEqual(ada);
    off();
  });

  it("opens the popup straight from the click once Google has loaded", async () => {
    await initAccount(root, { fetch: signedOutApi(() => reply(200, { user: ada })).f, loadGoogle, location: PROD });
    signInButton().dispatchEvent(new Event("pointerenter"));
    await settle();
    let opened = false;
    popup = () => (opened = true);
    signInButton().click();
    expect(opened).toBe(true); // synchronously, inside the click
  });

  it("says so when sign-in fails, and offers the button again", async () => {
    await initAccount(root, { fetch: signedOutApi(() => reply(401, { error: "invalid_token" })).f, loadGoogle, location: PROD });
    signInButton().click();
    await settle();
    await settle();
    expect(root.querySelector(".account-error")!.textContent).toBe("Couldn't sign in. Try again.");
    expect(signInButton().textContent).toBe("Sign in");
  });

  it("closing Google's window just brings the button back; a blocked window says so", async () => {
    const { f, calls } = signedOutApi(() => reply(500));
    await initAccount(root, { fetch: f, loadGoogle, location: PROD });
    popup = (cfg) => cfg.error_callback!({ type: "popup_closed" });
    signInButton().click();
    await settle();
    expect(root.querySelector(".account-error")).toBeNull();
    expect(signInButton()).not.toBeNull();

    popup = (cfg) => cfg.error_callback!({ type: "popup_failed_to_open" });
    signInButton().click();
    await settle();
    expect(root.querySelector(".account-error")!.textContent).toBe("Your browser blocked Google's window. Click Sign in again.");
    expect(calls).toHaveLength(1); // only /api/me
  });

  it("says when Google can't be reached, and can try again", async () => {
    let fail = true;
    const load = vi.fn(async () => {
      if (fail) throw new Error("offline");
      return google;
    });
    await initAccount(root, { fetch: signedOutApi(() => reply(200, { user: ada })).f, loadGoogle: load, location: PROD });
    signInButton().click();
    await settle();
    expect(root.querySelector(".account-error")!.textContent).toBe("Couldn't reach Google. Try again.");
    fail = false;
    signInButton().click();
    await settle();
    await settle();
    expect(root.querySelector(".account-button")!.textContent).toBe("Ada");
  });

  it("shows the person when already signed in, without loading Google", async () => {
    await initAccount(root, { fetch: async () => reply(200, { user: { ...ada, picture: null } }), loadGoogle, location: PROD });
    expect(loadGoogle).not.toHaveBeenCalled();
    const button = root.querySelector(".account-button")!;
    expect(button.textContent).toBe("AAda"); // initial avatar + first name
    expect(button.getAttribute("title")).toBe("Signed in as ada@example.com");
  });

  it("shows the sync note in the menu, and updates it while open", async () => {
    let text: string | null = null;
    setAccountMenuNote(() => text);
    await initAccount(root, { fetch: async () => reply(200, { user: ada }), loadGoogle, location: PROD });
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
    const f = async () => (signedIn ? reply(200, { user: ada }) : reply(401, { error: "signed_out" }));
    await initAccount(root, { fetch: f as typeof fetch, loadGoogle, location: PROD });
    expect(currentUser()).toEqual(ada);
    signedIn = false;
    await recheckAccount();
    expect(currentUser()).toBeNull();
    expect(signInButton().textContent).toBe("Sign in");
  });
});
