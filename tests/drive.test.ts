import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDoc, describeStatus, docName, DriveError, ensureFolder, multipartBody, saveDraftToDrive } from "../src/drive";

type Call = { url: string; init: RequestInit };

function mockFetch(responses: Array<{ status?: number; body: unknown }>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const r = responses.shift();
    if (!r) throw new Error("unexpected fetch " + String(url));
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

beforeEach(() => localStorage.clear());

describe("docName", () => {
  it("is '<date> — <title or Draft>'", () => {
    const d = new Date(2026, 11, 14);
    expect(docName("My essay", d)).toBe("2026-12-14 — My essay");
    expect(docName("  ", d)).toBe("2026-12-14 — Draft");
  });
});

describe("multipartBody", () => {
  it("has a JSON metadata part, then a text/plain part", () => {
    const body = multipartBody({ name: "n" }, "héllo\nworld", "B");
    expect(body).toBe(
      '--B\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"name":"n"}\r\n--B\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nhéllo\nworld\r\n--B--\r\n',
    );
  });
});

describe("ensureFolder", () => {
  it("finds an existing app folder and caches it", async () => {
    const { fn, calls } = mockFetch([{ body: { files: [{ id: "F1" }] } }]);
    expect(await ensureFolder("tok", fn)).toBe("F1");
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0].url);
    expect(url.pathname).toBe("/drive/v3/files");
    expect(url.searchParams.get("q")).toContain("name = 'Write or Explode Drafts'");
    expect(url.searchParams.get("q")).toContain("mimeType = 'application/vnd.google-apps.folder'");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(JSON.parse(localStorage.getItem("woe.driveFolderId")!)).toBe("F1");
  });

  it("creates the folder when none exists", async () => {
    const { fn, calls } = mockFetch([{ body: { files: [] } }, { body: { id: "NEW" } }]);
    expect(await ensureFolder("tok", fn)).toBe("NEW");
    expect(calls[1].init.method).toBe("POST");
    expect(JSON.parse(calls[1].init.body as string)).toEqual({
      name: "Write or Explode Drafts",
      mimeType: "application/vnd.google-apps.folder",
    });
  });

  it("uses the cached ID when it still exists", async () => {
    localStorage.setItem("woe.driveFolderId", JSON.stringify("CACHED"));
    const { fn, calls } = mockFetch([{ body: { id: "CACHED", trashed: false } }]);
    expect(await ensureFolder("tok", fn)).toBe("CACHED");
    expect(calls).toHaveLength(1);
  });

  it("re-finds the folder when the cached one was deleted or trashed", async () => {
    localStorage.setItem("woe.driveFolderId", JSON.stringify("GONE"));
    const { fn } = mockFetch([{ status: 404, body: { error: { message: "not found" } } }, { body: { files: [{ id: "F2" }] } }]);
    expect(await ensureFolder("tok", fn)).toBe("F2");

    localStorage.setItem("woe.driveFolderId", JSON.stringify("TRASHED"));
    const m2 = mockFetch([{ body: { id: "TRASHED", trashed: true } }, { body: { files: [] } }, { body: { id: "F3" } }]);
    expect(await ensureFolder("tok", m2.fn)).toBe("F3");
  });
});

describe("createDoc", () => {
  it("does a multipart upload that converts to a Google Doc", async () => {
    const { fn, calls } = mockFetch([{ body: { id: "D1", webViewLink: "https://docs.google.com/document/d/D1/edit" } }]);
    const doc = await createDoc("tok", { name: "2026-12-14 — T", text: "Body", folderId: "F1" }, fn);
    expect(doc.webViewLink).toContain("D1");
    const { url, init } = calls[0];
    expect(url).toBe("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink");
    expect(init.method).toBe("POST");
    const ct = (init.headers as Record<string, string>)["Content-Type"];
    const boundary = ct.match(/^multipart\/related; boundary=(.+)$/)![1];
    const body = init.body as string;
    expect(body).toBe(
      multipartBody({ name: "2026-12-14 — T", mimeType: "application/vnd.google-apps.document", parents: ["F1"] }, "Body", boundary),
    );
  });
});

describe("saveDraftToDrive", () => {
  it("surfaces API failures as DriveError with a readable message", async () => {
    const { fn } = mockFetch([{ status: 401, body: {} }]);
    await expect(saveDraftToDrive("tok", { text: "x", title: "", date: new Date() }, fn)).rejects.toThrow(DriveError);
  });

  it("maps network failures", async () => {
    const fn = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    await expect(ensureFolder("tok", fn)).rejects.toThrow(/Couldn’t reach Google Drive/);
  });
});

describe("describeStatus", () => {
  it("explains common statuses", () => {
    expect(describeStatus(401)).toMatch(/expired/);
    expect(describeStatus(403, "API disabled")).toMatch(/API disabled/);
    expect(describeStatus(503)).toMatch(/busy/);
  });
});
