import { afterEach, describe, expect, it, vi } from "vitest";
import { API_TIMEOUT_MS, ApiUnreachable, createApi, errorCode, isSignedOut } from "../src/lib/api";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A fetch that never answers; only an abort (the timeout) ends it, as with a real fetch. */
const hang = (_input: RequestInfo | URL, init?: RequestInit) =>
  new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));

afterEach(() => {
  vi.useRealTimers();
});

describe("createApi", () => {
  it("sends same-origin JSON, with a Content-Type only when there's a body", async () => {
    const f = vi.fn(async () => json(200, {}));
    const api = createApi(f as unknown as typeof fetch);
    await api.request("GET", "/api/me");
    await api.request("POST", "/api/drive/token", { body: {} });
    expect(f.mock.calls[0]).toEqual(["/api/me", expect.objectContaining({ method: "GET", credentials: "same-origin", headers: { Accept: "application/json" }, body: undefined })]);
    expect(f.mock.calls[1]).toEqual([
      "/api/drive/token",
      expect.objectContaining({ method: "POST", credentials: "same-origin", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: "{}" }),
    ]);
  });

  it("returns any HTTP answer, parsing the body only when it's JSON", async () => {
    const answers = [json(401, { error: "signed_out" }), new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain" } }), new Response("{bad", { status: 200, headers: { "Content-Type": "application/json" } })];
    const api = createApi((async () => answers.shift()!) as typeof fetch);
    expect(await api.request("GET", "/api/me")).toEqual({ status: 401, ok: false, body: { error: "signed_out" } });
    expect(await api.request("GET", "/api/me")).toEqual({ status: 404, ok: false, body: undefined });
    expect(await api.request("GET", "/api/me")).toEqual({ status: 200, ok: true, body: undefined });
  });

  it("rejects with ApiUnreachable on a network error", async () => {
    const api = createApi((async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch);
    await expect(api.request("GET", "/api/me")).rejects.toBeInstanceOf(ApiUnreachable);
  });

  it("gives up after API_TIMEOUT_MS by default, or the timeout asked for", async () => {
    vi.useFakeTimers();
    const api = createApi(hang as typeof fetch);
    const byDefault = api.request("DELETE", "/api/session").catch((e: unknown) => e);
    const sooner = api.request("GET", "/api/me", { timeoutMs: 5000 }).catch((e: unknown) => e);
    let settled = 0;
    void byDefault.then(() => settled++);
    void sooner.then(() => settled++);
    await vi.advanceTimersByTimeAsync(5000);
    expect(settled).toBe(1);
    expect(await sooner).toBeInstanceOf(ApiUnreachable);
    await vi.advanceTimersByTimeAsync(API_TIMEOUT_MS - 5000);
    expect(await byDefault).toBeInstanceOf(ApiUnreachable);
  });
});

describe("errorCode and isSignedOut", () => {
  it("read the error code from an error answer", () => {
    expect(errorCode({ status: 403, ok: false, body: { error: "quota_exceeded" } })).toBe("quota_exceeded");
    expect(errorCode({ status: 500, ok: false, body: undefined })).toBeUndefined();
    expect(errorCode({ status: 400, ok: false, body: { error: 7 } })).toBeUndefined();
    expect(isSignedOut({ status: 401, ok: false, body: { error: "signed_out" } })).toBe(true);
    expect(isSignedOut({ status: 401, ok: false, body: undefined })).toBe(false);
    expect(isSignedOut({ status: 403, ok: false, body: { error: "signed_out" } })).toBe(false);
  });
});
