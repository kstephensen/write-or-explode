import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DRIVE_SCOPE } from "../src/drive/api";
import { describeGoogleError, DriveAuth, GAPI_SRC, GIS_SRC, GoogleError, loadScript, pickerKey, pickFolder } from "../src/drive/auth";

type Mode = "grant" | "deny" | "closed" | "blocked" | "noscope";

/** A fake GIS token client. Replies on a later tick, like the real popup. */
function fakeGis(mode: { current: Mode }) {
  const requests: Array<{ prompt?: string } | undefined> = [];
  const configs: Array<{ client_id: string; scope: string }> = [];
  window.google = {
    accounts: {
      oauth2: {
        initTokenClient(config) {
          configs.push({ client_id: config.client_id, scope: config.scope });
          return {
            requestAccessToken(o) {
              requests.push(o);
              setTimeout(() => {
                const m = mode.current;
                if (m === "closed") config.error_callback?.({ type: "popup_closed" });
                else if (m === "blocked") config.error_callback?.({ type: "popup_failed_to_open" });
                else if (m === "deny") config.callback({ error: "access_denied" });
                else config.callback({ access_token: `tok${requests.length}`, expires_in: 3599, scope: m === "noscope" ? "email" : config.scope });
              }, 0);
            },
          };
        },
        hasGrantedAllScopes: (resp, ...scopes) => scopes.every((s) => (resp.scope ?? "").split(" ").includes(s)),
      },
    },
  };
  return { requests, configs };
}

beforeEach(() => {
  delete window.google;
  delete window.gapi;
  document.head.querySelectorAll("script").forEach((s) => s.remove());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("DriveAuth, signed in", () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  it("gets the token from the Worker, with no Google script and no window", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const auth = new DriveAuth("cid", {
      account: () => ({ drive: true }),
      fetch: async (input, init) => {
        calls.push([String(input), init]);
        return json(200, { access_token: "server-token", expires_in: 3599 });
      },
    });
    expect(await auth.requestToken()).toBe("server-token");
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe("/api/drive/token");
    expect(calls[0][1]).toMatchObject({ method: "POST", credentials: "same-origin", body: "{}", headers: { "Content-Type": "application/json" } });
    expect(document.querySelector("script")).toBeNull();
    expect(auth.hasToken).toBe(true);
    // Kept until shortly before it expires.
    expect(await auth.requestToken()).toBe("server-token");
    expect(calls).toHaveLength(1);
    auth.invalidate();
    await auth.requestToken();
    expect(calls).toHaveLength(2);
  });

  it("says Drive needs connecting, without asking the Worker, when the account says it isn't", async () => {
    const f = vi.fn();
    const auth = new DriveAuth("cid", { account: () => ({ drive: false }), fetch: f });
    await expect(auth.requestToken()).rejects.toMatchObject({ kind: "connect" });
    expect(f).not.toHaveBeenCalled();
  });

  it("maps the Worker's answers: 409 connect, 401 signedOut, others and network errors load", async () => {
    const answers: (() => Promise<Response>)[] = [
      async () => json(409, { error: "drive_not_connected" }),
      async () => json(401, { error: "signed_out" }),
      async () => json(502, { error: "google_unavailable" }),
      async () => json(200, { nope: true }),
      async () => {
        throw new TypeError("offline");
      },
    ];
    const kinds: string[] = [];
    for (const answer of answers) {
      const auth = new DriveAuth("cid", { account: () => ({ drive: true }), fetch: answer });
      await auth.requestToken().catch((e: GoogleError) => kinds.push(e.kind));
    }
    expect(kinds).toEqual(["connect", "signedOut", "load", "load", "load"]);
  });

  it("uses Google's popup when signed out", async () => {
    const { requests } = fakeGis({ current: "grant" });
    const f = vi.fn();
    const auth = new DriveAuth("cid", { account: () => null, fetch: f });
    const token = auth.requestToken();
    expect(requests).toHaveLength(1);
    expect(await token).toBe("tok1");
    expect(f).not.toHaveBeenCalled();
  });
});

describe("DriveAuth", () => {
  it("opens the popup synchronously, inside the user gesture", async () => {
    const { requests, configs } = fakeGis({ current: "grant" });
    const auth = new DriveAuth("cid");
    const p = auth.requestToken();
    expect(requests).toHaveLength(1); // before any await
    expect(configs).toEqual([{ client_id: "cid", scope: DRIVE_SCOPE }]);
    expect(await p).toBe("tok1");
    expect(auth.hasToken).toBe(true);
  });

  it("reuses the token until it nearly expires, and after invalidate() asks without the consent prompt", async () => {
    const { requests } = fakeGis({ current: "grant" });
    const auth = new DriveAuth("cid");
    await auth.requestToken();
    expect(await auth.requestToken()).toBe("tok1");
    expect(requests).toHaveLength(1);

    auth.invalidate();
    expect(auth.hasToken).toBe(false);
    expect(await auth.requestToken()).toBe("tok2");
    expect(requests[1]).toEqual({ prompt: "" });
  });

  it("asks again once the token is within a minute of expiring", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { requests } = fakeGis({ current: "grant" });
    const auth = new DriveAuth("cid");
    await auth.requestToken();
    vi.setSystemTime(Date.now() + 3599_000 - 59_000);
    expect(auth.hasToken).toBe(false);
    await auth.requestToken();
    expect(requests).toHaveLength(2);
  });

  for (const [mode, kind] of [
    ["deny", "denied"],
    ["closed", "closed"],
    ["blocked", "blocked"],
    ["noscope", "scope"],
  ] as const) {
    it(`rejects with "${kind}" when the popup ${mode}`, async () => {
      fakeGis({ current: mode });
      const auth = new DriveAuth("cid");
      await expect(auth.requestToken()).rejects.toMatchObject({ kind });
      expect(auth.hasToken).toBe(false);
    });
  }

  it("loads GIS first when it isn't there yet", async () => {
    const auth = new DriveAuth("cid");
    const p = auth.requestToken();
    const tag = document.head.querySelector<HTMLScriptElement>(`script[src="${GIS_SRC}"]`)!;
    expect(tag).not.toBeNull();
    fakeGis({ current: "grant" });
    tag.onload!(new Event("load"));
    expect(await p).toBe("tok1");
  });

  it('rejects with "load" when GIS can\'t load', async () => {
    const auth = new DriveAuth("cid");
    const p = auth.requestToken();
    document.head.querySelector<HTMLScriptElement>(`script[src="${GIS_SRC}"]`)!.onerror!(new Event("error"));
    await expect(p).rejects.toMatchObject({ kind: "load" });
  });
});

describe("loadScript", () => {
  it("adds one tag however often it's called, and can retry after a failure", async () => {
    const src = "https://example.test/a.js";
    const a = loadScript(src);
    const b = loadScript(src);
    expect(a).toBe(b);
    const tags = () => document.head.querySelectorAll(`script[src="${src}"]`);
    expect(tags()).toHaveLength(1);
    (tags()[0] as HTMLScriptElement).onerror!(new Event("error"));
    await expect(a).rejects.toBeInstanceOf(GoogleError);
    expect(tags()).toHaveLength(0);

    const c = loadScript(src);
    expect(c).not.toBe(a);
    (tags()[0] as HTMLScriptElement).onload!(new Event("load"));
    await expect(c).resolves.toBeUndefined();
  });

  it("waits for a tag another module added, instead of adding a second", async () => {
    const src = "https://example.test/shared.js";
    const other = Object.assign(document.createElement("script"), { src });
    document.head.append(other);
    const p = loadScript(src);
    expect(document.head.querySelectorAll(`script[src="${src}"]`)).toHaveLength(1);
    other.dispatchEvent(new Event("load"));
    await expect(p).resolves.toBeUndefined();
    other.remove();
  });
});

describe("describeGoogleError", () => {
  it("names the shortcut where pressing again helps", () => {
    expect(describeGoogleError("blocked", "Ctrl+Shift+S")).toContain("press Ctrl+Shift+S again");
    expect(describeGoogleError("closed", "⌘⇧S")).toBe("Google sign-in was closed, so nothing was saved.");
  });
});

describe("pickerKey", () => {
  it("reads the build's key, or is empty", () => {
    vi.stubEnv("VITE_GOOGLE_PICKER_API_KEY", "");
    expect(pickerKey()).toBe("");
    vi.stubEnv("VITE_GOOGLE_PICKER_API_KEY", " k ");
    expect(pickerKey()).toBe("k");
  });
});

describe("pickFolder", () => {
  function fakePicker(reply: { action: string; docs?: Array<{ id: string; name?: string }> }) {
    const calls: Array<[string, unknown]> = [];
    const view = {
      setSelectFolderEnabled: (v: boolean) => (calls.push(["setSelectFolderEnabled", v]), view),
      setIncludeFolders: (v: boolean) => (calls.push(["setIncludeFolders", v]), view),
      setMimeTypes: (v: string) => (calls.push(["setMimeTypes", v]), view),
      setParent: (v: string) => (calls.push(["setParent", v]), view),
      setMode: (v: string) => (calls.push(["setMode", v]), view),
    };
    let cb: (d: typeof reply) => void = () => {};
    const builder: Record<string, unknown> = {};
    for (const m of ["addView", "setOAuthToken", "setDeveloperKey", "setAppId", "setTitle"]) {
      builder[m] = (v: unknown) => (calls.push([m, m === "addView" ? "view" : v]), builder);
    }
    builder.setCallback = (f: typeof cb) => ((cb = f), builder);
    builder.build = () => ({ setVisible: () => setTimeout(() => cb(reply), 0), dispose: () => calls.push(["dispose", null]) });
    window.gapi = { load: (_name, c) => c.callback() };
    window.google = {
      picker: {
        DocsView: function (id: string) {
          calls.push(["DocsView", id]);
          return view;
        } as unknown as new (id: string) => typeof view,
        PickerBuilder: function () {
          return builder;
        } as unknown as new () => never,
        ViewId: { DOCS: "docs" },
        DocsViewMode: { LIST: "list" },
        Action: { PICKED: "picked", CANCEL: "cancel" },
      },
    };
    return calls;
  }

  it("shows folders only, starting in My Drive, with the app ID, key and token, and returns the pick", async () => {
    vi.stubEnv("VITE_GOOGLE_PICKER_API_KEY", "the-key");
    const calls = fakePicker({ action: "picked", docs: [{ id: "F1", name: "Essays" }] });
    expect(await pickFolder("tok")).toEqual({ id: "F1", name: "Essays" });
    expect(calls).toEqual(
      expect.arrayContaining([
        ["DocsView", "docs"],
        ["setParent", "root"],
        ["setMode", "list"],
        ["setSelectFolderEnabled", true],
        ["setIncludeFolders", true],
        ["setMimeTypes", "application/vnd.google-apps.folder"],
        ["setOAuthToken", "tok"],
        ["setDeveloperKey", "the-key"],
        ["setAppId", "82995712065"],
        ["dispose", null],
      ]),
    );
  });

  it("returns null when cancelled", async () => {
    fakePicker({ action: "cancel" });
    expect(await pickFolder("tok")).toBeNull();
  });

  it("loads api.js and the picker module when they aren't there", async () => {
    const p = pickFolder("tok").catch((e: unknown) => e);
    const tag = document.head.querySelector<HTMLScriptElement>(`script[src="${GAPI_SRC}"]`)!;
    expect(tag).not.toBeNull();
    tag.onerror!(new Event("error"));
    expect(await p).toMatchObject({ kind: "load" });
  });
});
