import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountsAvailable, currentUser, fetchMe, initAccount, onAccountChange, parseUser, type AccountUser } from "../src/account";
import type { GisId } from "../src/gis";

const loc = (url: string) => {
  const u = new URL(url);
  return { protocol: u.protocol, origin: u.origin, hostname: u.hostname };
};

const ada: AccountUser = { name: "Ada Lovelace", email: "ada@example.com", picture: "https://lh3.googleusercontent.com/a/ada" };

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
    expect(parseUser({ user: { email: "x@y.z", name: "", picture: "http://insecure" } })).toEqual({ email: "x@y.z", name: null, picture: null });
  });
  it("rejects anything else", () => {
    for (const v of [undefined, null, "<html>", {}, { user: null }, { user: { name: "No email" } }]) expect(parseUser(v)).toBeNull();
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
  let gisConfig: Parameters<GisId["initialize"]>[0] | null;
  const gis: GisId = {
    initialize: (cfg) => {
      gisConfig = cfg;
    },
    renderButton: (parent) => {
      const b = document.createElement("button");
      b.textContent = "Sign in with Google";
      b.addEventListener("click", () => gisConfig!.callback({ credential: "stub.jwt" }));
      parent.append(b);
    },
  };

  beforeEach(() => {
    document.body.innerHTML = '<div id="account"></div>';
    root = document.getElementById("account")!;
    gisConfig = null;
  });

  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("stays hidden, fetching nothing, where sign-in can't work", async () => {
    const f = vi.fn();
    const load = vi.fn();
    await initAccount(root, { fetch: f, loadGis: load, location: loc("file:///dist/index.html"), dev: false });
    expect(root.hidden).toBe(true);
    expect(f).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it("stays hidden, without loading Google, when the API isn't there", async () => {
    const load = vi.fn();
    await initAccount(root, { fetch: async () => reply(404, "Not found", "text/plain"), loadGis: load, location: PROD });
    expect(root.hidden).toBe(true);
    expect(load).not.toHaveBeenCalled();
  });

  it("stays hidden when Google's library won't load", async () => {
    await initAccount(root, { fetch: async () => reply(401, { error: "signed_out" }), loadGis: () => Promise.reject(new Error("offline")), location: PROD });
    expect(root.hidden).toBe(true);
  });

  it("shows Google's button when signed out, and signs in with its credential", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const f = async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push([String(input), init]);
      if (String(input) === "/api/me") return reply(401, { error: "signed_out" });
      return reply(200, { user: ada });
    };
    const changes: (AccountUser | null)[] = [];
    const off = onAccountChange((u) => changes.push(u));
    await initAccount(root, { fetch: f as typeof fetch, loadGis: async () => gis, location: PROD });
    expect(root.hidden).toBe(false);
    expect(gisConfig).toMatchObject({ client_id: expect.stringContaining(".apps.googleusercontent.com"), auto_select: false });

    root.querySelector("button")!.click();
    await settle();
    await settle();
    const [url, init] = calls[1];
    expect(url).toBe("/api/session");
    expect(init).toMatchObject({ method: "POST", headers: { "Content-Type": "application/json" } });
    expect(JSON.parse(String(init!.body))).toEqual({ credential: "stub.jwt" });
    expect(root.querySelector(".account-button")!.textContent).toBe("Ada");
    expect(currentUser()).toEqual(ada);
    expect(changes.at(-1)).toEqual(ada);
    off();
  });

  it("says so when sign-in fails, and offers the button again", async () => {
    const f = async (input: RequestInfo | URL) =>
      String(input) === "/api/me" ? reply(401, { error: "signed_out" }) : reply(401, { error: "invalid_token" });
    await initAccount(root, { fetch: f as typeof fetch, loadGis: async () => gis, location: PROD });
    root.querySelector("button")!.click();
    await settle();
    await settle();
    expect(root.querySelector(".account-error")!.textContent).toBe("Couldn't sign in. Try again.");
    expect(root.querySelector("button")!.textContent).toBe("Sign in with Google");
  });

  it("shows the person when already signed in, without loading Google", async () => {
    const load = vi.fn();
    await initAccount(root, { fetch: async () => reply(200, { user: { ...ada, picture: null } }), loadGis: load, location: PROD });
    expect(load).not.toHaveBeenCalled();
    const button = root.querySelector(".account-button")!;
    expect(button.textContent).toBe("AAda"); // initial avatar + first name
    expect(button.getAttribute("title")).toBe("Signed in as ada@example.com");
  });
});
