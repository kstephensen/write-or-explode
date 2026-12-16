import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { PrefsResponse } from "../../shared/api";
import { PREFS_LIMITS, type PrefsWire } from "../../shared/prefs";
import { call, claims, count, PROD, req, signIn, T0 } from "./helpers";

beforeEach(async () => {
  await env.DB.batch(
    ["user_prefs", "dictionary_words", "auth_sessions", "users"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
});

const URL_PREFS = `${PROD}/api/prefs`;

const PREFS: PrefsWire = {
  goalType: "words",
  minutes: 20,
  words: 750,
  graceSeconds: 8,
  hardcore: false,
  hideText: true,
  downloadFormat: "txt",
  driveFolder: { id: "1AbC-d_E", name: "Drafts" },
};

const get = (cookie: string) => call(req("GET", URL_PREFS, { cookie }));
const put = (cookie: string, body: unknown, now = T0) => call(req("PUT", URL_PREFS, { cookie, body }), now);
const read = async (res: Response) => (await res.json()) as PrefsResponse;

describe("GET /api/prefs", () => {
  it("is empty for a new account", async () => {
    const cookie = await signIn();
    const res = await get(cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ prefs: null, words: [] });
  });

  it("needs sign-in", async () => {
    expect((await call(req("GET", URL_PREFS))).status).toBe(401);
    expect((await call(req("PUT", URL_PREFS, { body: { prefs: PREFS } }))).status).toBe(401);
  });
});

describe("PUT /api/prefs", () => {
  it("saves the settings, and each save replaces the last", async () => {
    const cookie = await signIn();
    expect(await read(await put(cookie, { prefs: PREFS }))).toEqual({ prefs: PREFS, words: [] });
    const next = { ...PREFS, minutes: 30, driveFolder: null };
    expect((await read(await put(cookie, { prefs: next }, T0 + 1000))).prefs).toEqual(next);
    expect((await read(await get(cookie))).prefs).toEqual(next);
    const row = await env.DB.prepare("SELECT updated_at FROM user_prefs").first<{ updated_at: number }>();
    expect(row?.updated_at).toBe(T0 + 1000);
  });

  it("adds and removes dictionary words, and leaves the settings alone", async () => {
    const cookie = await signIn();
    await put(cookie, { prefs: PREFS });
    await put(cookie, { words: { add: ["Zanzibar", "Ada", "Ada"], remove: [] } });
    const res = await read(await put(cookie, { words: { add: ["naïve"], remove: ["Zanzibar", "never-added"] } }));
    expect(res).toEqual({ prefs: PREFS, words: ["Ada", "naïve"] });
  });

  it("keeps each person's settings and words apart", async () => {
    const ada = await signIn();
    const bob = await signIn(PROD, claims({ sub: "999", email: "bob@example.com" }));
    await put(ada, { prefs: PREFS, words: { add: ["Ada"], remove: [] } });
    expect(await read(await get(bob))).toEqual({ prefs: null, words: [] });
  });

  it("refuses anything that isn't valid, and stores nothing", async () => {
    const cookie = await signIn();
    const bad: unknown[] = [
      null,
      [],
      { prefs: { ...PREFS, title: "secret" } },
      { prefs: { ...PREFS, minutes: 0 } },
      { prefs: { ...PREFS, graceSeconds: 5.5 } },
      { prefs: { ...PREFS, downloadFormat: "pdf" } },
      { prefs: { ...PREFS, driveFolder: { id: "../x", name: "x" } } },
      { prefs: { ...PREFS, driveFolder: { id: "x", name: "" } } },
      { words: { add: ["two words"], remove: [] } },
      { words: { add: ["x".repeat(65)], remove: [] } },
      { words: { add: "Ada" } },
      { words: { add: [], remove: [], other: [] } },
      { prefs: PREFS, extra: 1 },
    ];
    for (const body of bad) expect((await put(cookie, body)).status, JSON.stringify(body)).toBe(400);
    expect(await count("SELECT count(*) AS n FROM user_prefs")).toBe(0);
    expect(await count("SELECT count(*) AS n FROM dictionary_words")).toBe(0);
  });

  it("caps the dictionary and the changes per request", async () => {
    const cookie = await signIn();
    const words = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `w${from + i}`);
    expect((await put(cookie, { words: { add: words(PREFS_LIMITS.wordOps + 1), remove: [] } })).status).toBe(413);
    for (let i = 0; i < PREFS_LIMITS.words; i += PREFS_LIMITS.wordOps) {
      expect((await put(cookie, { words: { add: words(PREFS_LIMITS.wordOps, i), remove: [] } })).status).toBe(200);
    }
    const over = await put(cookie, { words: { add: ["one-more"], remove: [] } });
    expect(over.status).toBe(403);
    expect(await over.json()).toEqual({ error: "quota_exceeded" });
    expect(await count("SELECT count(*) AS n FROM dictionary_words")).toBe(PREFS_LIMITS.words);
  });
});
