import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  APP_FOLDER_NAME,
  clearChosenFolder,
  describeError,
  DriveError,
  ensureAppFolder,
  folderLink,
  GOOGLE_DOC_MIME,
  isDriveOrigin,
  loadChosenFolder,
  moveFile,
  multipartBody,
  saveChosenFolder,
  saveToDrive,
  uploadFile,
} from "../src/drive/api";

type Call = { url: string; init: RequestInit };
type Reply = { status?: number; body?: unknown } | "network";

function mockFetch(replies: Reply[]) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const r = replies.shift();
    if (!r) throw new Error("unexpected fetch " + String(url));
    if (r === "network") throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200 });
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

const route = (c: Call) => `${c.init.method ?? "GET"} ${new URL(c.url).pathname}`;
const err = (status: number, reason?: string): Reply => ({
  status,
  body: { error: { code: status, message: "x", errors: reason ? [{ reason }] : [] } },
});
const FILE = { name: "2026-12-14-essay.md", content: "# Essay\n\nHello.\n", mimeType: "text/markdown" };
const UPLOADED = { id: "FILE1", name: FILE.name };

/** The JSON metadata part of a multipart upload body. */
function metadataOf(c: Call): { name: string; mimeType: string; parents: string[] } {
  const body = c.init.body as string;
  return JSON.parse(body.split("\r\n")[3]);
}

beforeEach(() => localStorage.clear());

describe("isDriveOrigin", () => {
  it("allows the live site and localhost", () => {
    expect(isDriveOrigin({ protocol: "https:", hostname: "writeorexplode.com" })).toBe(true);
    expect(isDriveOrigin({ protocol: "https:", hostname: "www.writeorexplode.com" })).toBe(true);
    expect(isDriveOrigin({ protocol: "http:", hostname: "localhost" })).toBe(true);
  });

  it("refuses file://, previews, 127.0.0.1 and plain http on the live domain", () => {
    expect(isDriveOrigin({ protocol: "file:", hostname: "" })).toBe(false);
    expect(isDriveOrigin({ protocol: "https:", hostname: "abc123-write-or-explode.kasen.workers.dev" })).toBe(false);
    expect(isDriveOrigin({ protocol: "http:", hostname: "127.0.0.1" })).toBe(false);
    expect(isDriveOrigin({ protocol: "http:", hostname: "writeorexplode.com" })).toBe(false);
    expect(isDriveOrigin({ protocol: "https:", hostname: "writeorexplode.com.evil.test" })).toBe(false);
  });
});

describe("describeError", () => {
  it("says what to do for each kind of failure", () => {
    expect(describeError(undefined)).toMatch(/Couldn’t reach Google Drive/);
    expect(describeError(401, "Ctrl+Shift+S")).toBe("Your Google sign-in ran out. Press Ctrl+Shift+S to sign in again.");
    expect(describeError(429)).toMatch(/busy/);
    expect(describeError(503)).toMatch(/busy/);
    expect(describeError(400)).toBe("Drive didn’t save it (error 400). Your draft is still here.");
  });
});

describe("chosen folder", () => {
  it("round-trips and ignores junk", () => {
    expect(loadChosenFolder()).toBeNull();
    saveChosenFolder({ id: "F1", name: "Essays" });
    expect(loadChosenFolder()).toEqual({ id: "F1", name: "Essays" });
    clearChosenFolder();
    expect(loadChosenFolder()).toBeNull();
    localStorage.setItem("woe.driveFolder", JSON.stringify({ id: 4 }));
    expect(loadChosenFolder()).toBeNull();
    localStorage.setItem("woe.driveFolder", "not json");
    expect(loadChosenFolder()).toBeNull();
  });
});

describe("multipartBody", () => {
  it("has a JSON metadata part, then the file in its own type", () => {
    expect(multipartBody({ name: "n" }, "héllo\n\nworld\n", "text/markdown", "B")).toBe(
      '--B\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"name":"n"}\r\n' +
        "--B\r\nContent-Type: text/markdown; charset=UTF-8\r\n\r\nhéllo\n\nworld\n\r\n--B--\r\n",
    );
  });
});

describe("uploadFile", () => {
  it("creates the file in one folder with a multipart upload", async () => {
    const { fn, calls } = mockFetch([{ body: UPLOADED }]);
    expect(await uploadFile("tok", FILE, "PARENT", fn)).toEqual(UPLOADED);
    const url = new URL(calls[0].url);
    expect(url.origin + url.pathname).toBe("https://www.googleapis.com/upload/drive/v3/files");
    expect(url.searchParams.get("uploadType")).toBe("multipart");
    expect(url.searchParams.get("fields")).toBe("id,name");
    expect(calls[0].init.method).toBe("POST");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer tok");
    expect(headers["Content-Type"]).toMatch(/^multipart\/related; boundary=woe-/);
    expect(metadataOf(calls[0])).toEqual({ name: FILE.name, mimeType: "text/markdown", parents: ["PARENT"] });
    expect(calls[0].init.body).toContain("Content-Type: text/markdown; charset=UTF-8\r\n\r\n# Essay\n\nHello.\n");
  });

  it("throws a DriveError with the status and reason", async () => {
    const { fn } = mockFetch([err(403, "insufficientFilePermissions")]);
    const e = await uploadFile("tok", FILE, "P", fn).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DriveError);
    expect(e).toMatchObject({ status: 403, reason: "insufficientFilePermissions" });
  });

  it("turns a network failure into a DriveError with no status", async () => {
    const { fn } = mockFetch(["network"]);
    const e = await uploadFile("tok", FILE, "P", fn).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DriveError);
    expect((e as DriveError).status).toBeUndefined();
  });

  it("describes a rate-limit 403 as busy", async () => {
    const { fn } = mockFetch([err(403, "userRateLimitExceeded")]);
    const e = (await uploadFile("tok", FILE, "P", fn).catch((x: unknown) => x)) as DriveError;
    expect(e.status).toBe(403);
    expect(e.message).toMatch(/busy/);
  });
});

describe("ensureAppFolder", () => {
  it("finds the app's folder by its tag and caches it", async () => {
    const { fn, calls } = mockFetch([{ body: { files: [{ id: "APP" }] } }]);
    expect(await ensureAppFolder("tok", fn)).toBe("APP");
    expect(calls.map(route)).toEqual(["GET /drive/v3/files"]);
    const q = new URL(calls[0].url).searchParams.get("q")!;
    expect(q).toContain("mimeType = 'application/vnd.google-apps.folder'");
    expect(q).toContain("trashed = false");
    expect(q).toContain("appProperties has { key='woe' and value='drafts' }");
    expect(JSON.parse(localStorage.getItem("woe.driveAppFolder")!)).toEqual({ id: "APP" });
  });

  it("creates the folder, tagged, when there isn't one", async () => {
    const { fn, calls } = mockFetch([{ body: { files: [] } }, { body: { id: "NEW" } }]);
    expect(await ensureAppFolder("tok", fn)).toBe("NEW");
    expect(calls.map(route)).toEqual(["GET /drive/v3/files", "POST /drive/v3/files"]);
    expect(JSON.parse(calls[1].init.body as string)).toEqual({
      name: APP_FOLDER_NAME,
      mimeType: "application/vnd.google-apps.folder",
      appProperties: { woe: "drafts" },
    });
  });

  it("uses the cached folder while it exists", async () => {
    localStorage.setItem("woe.driveAppFolder", JSON.stringify({ id: "CACHED" }));
    const { fn, calls } = mockFetch([{ body: { id: "CACHED", trashed: false } }]);
    expect(await ensureAppFolder("tok", fn)).toBe("CACHED");
    expect(calls.map(route)).toEqual(["GET /drive/v3/files/CACHED"]);
  });

  it("looks again when the cached folder is trashed or gone", async () => {
    for (const first of [{ body: { id: "OLD", trashed: true } }, err(404, "notFound")]) {
      localStorage.setItem("woe.driveAppFolder", JSON.stringify({ id: "OLD" }));
      const { fn, calls } = mockFetch([first, { body: { files: [] } }, { body: { id: "NEW" } }]);
      expect(await ensureAppFolder("tok", fn)).toBe("NEW");
      expect(calls).toHaveLength(3);
      expect(JSON.parse(localStorage.getItem("woe.driveAppFolder")!)).toEqual({ id: "NEW" });
    }
  });

  it("doesn't forget the cache on a 401", async () => {
    localStorage.setItem("woe.driveAppFolder", JSON.stringify({ id: "CACHED" }));
    const { fn } = mockFetch([err(401)]);
    await expect(ensureAppFolder("tok", fn)).rejects.toMatchObject({ status: 401 });
    expect(localStorage.getItem("woe.driveAppFolder")).not.toBeNull();
  });
});

describe("saveToDrive", () => {
  it("with no folder chosen, saves to the app folder", async () => {
    const { fn, calls } = mockFetch([{ body: { files: [] } }, { body: { id: "APP" } }, { body: UPLOADED }]);
    const r = await saveToDrive("tok", FILE, fn);
    expect(r).toEqual({ file: UPLOADED, folder: { id: "APP", name: "Write or Explode" }, fellBackFrom: undefined });
    expect(metadataOf(calls[2]).parents).toEqual(["APP"]);
  });

  it("saves to the chosen folder without touching the app folder", async () => {
    saveChosenFolder({ id: "PICKED", name: "Essays" });
    const { fn, calls } = mockFetch([{ body: UPLOADED }]);
    const r = await saveToDrive("tok", FILE, fn);
    expect(r.folder).toEqual({ id: "PICKED", name: "Essays" });
    expect(r.fellBackFrom).toBeUndefined();
    expect(calls.map(route)).toEqual(["POST /upload/drive/v3/files"]);
    expect(metadataOf(calls[0]).parents).toEqual(["PICKED"]);
  });

  for (const [label, reply] of [
    ["404", err(404, "notFound")],
    ["403 insufficientFilePermissions", err(403, "insufficientFilePermissions")],
    ["403 appNotAuthorizedToFile", err(403, "appNotAuthorizedToFile")],
  ] as const) {
    it(`falls back to the app folder and forgets the choice on ${label}`, async () => {
      saveChosenFolder({ id: "PICKED", name: "Essays" });
      localStorage.setItem("woe.driveAppFolder", JSON.stringify({ id: "APP" }));
      const { fn, calls } = mockFetch([reply, { body: { id: "APP" } }, { body: UPLOADED }]);
      const r = await saveToDrive("tok", FILE, fn);
      expect(r.folder).toEqual({ id: "APP", name: "Write or Explode" });
      expect(r.fellBackFrom).toEqual({ id: "PICKED", name: "Essays" });
      expect(metadataOf(calls[2]).parents).toEqual(["APP"]);
      expect(loadChosenFolder()).toBeNull();
    });
  }

  for (const [label, reply, status] of [
    ["a rate-limit 403", err(403, "userRateLimitExceeded"), 403],
    ["a full Drive (403 storageQuotaExceeded)", err(403, "storageQuotaExceeded"), 403],
    ["a 401", err(401), 401],
    ["a 500", err(500), 500],
    ["a network failure", "network" as const, undefined],
  ] as const) {
    it(`keeps the choice and throws on ${label}`, async () => {
      saveChosenFolder({ id: "PICKED", name: "Essays" });
      const { fn, calls } = mockFetch([reply]);
      await expect(saveToDrive("tok", FILE, fn)).rejects.toMatchObject({ status });
      expect(calls).toHaveLength(1);
      expect(loadChosenFolder()).toEqual({ id: "PICKED", name: "Essays" });
    });
  }

  it("says plainly when Drive is full", async () => {
    saveChosenFolder({ id: "PICKED", name: "Essays" });
    const { fn } = mockFetch([err(403, "storageQuotaExceeded")]);
    await expect(saveToDrive("tok", FILE, fn)).rejects.toThrow(/Google Drive is full/);
  });
});

describe("Google Docs", () => {
  it("asks Drive to make a Doc from the Markdown", async () => {
    const { fn, calls } = mockFetch([{ body: UPLOADED }]);
    await uploadFile("tok", { ...FILE, name: "2026-12-14 Essay", convertTo: GOOGLE_DOC_MIME }, "PARENT", fn);
    expect(metadataOf(calls[0])).toEqual({ name: "2026-12-14 Essay", mimeType: GOOGLE_DOC_MIME, parents: ["PARENT"] });
    expect(calls[0].init.body).toContain("Content-Type: text/markdown; charset=UTF-8\r\n\r\n# Essay");
  });

});

describe("moveFile", () => {
  it("moves the file from one folder to another", async () => {
    const { fn, calls } = mockFetch([{ body: UPLOADED }]);
    expect(await moveFile("tok", "FILE1", "APP", "PICKED", fn)).toEqual(UPLOADED);
    const url = new URL(calls[0].url);
    expect(route(calls[0])).toBe("PATCH /drive/v3/files/FILE1");
    expect(url.searchParams.get("addParents")).toBe("PICKED");
    expect(url.searchParams.get("removeParents")).toBe("APP");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("throws a DriveError when Drive refuses", async () => {
    const { fn } = mockFetch([err(403, "insufficientFilePermissions")]);
    await expect(moveFile("tok", "FILE1", "APP", "PICKED", fn)).rejects.toBeInstanceOf(DriveError);
  });
});

describe("folderLink", () => {
  it("links to the folder in Drive, only for plain Drive IDs", () => {
    expect(folderLink("1AbC-d_9")).toBe("https://drive.google.com/drive/folders/1AbC-d_9");
    expect(folderLink("../x")).toBeNull();
    expect(folderLink("a?b")).toBeNull();
    expect(folderLink("")).toBeNull();
  });
});
