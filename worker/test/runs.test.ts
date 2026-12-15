import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { RunWire } from "../../shared/runs";
import { call, claims, count, DAY, PROD, req, signIn, T0 } from "./helpers";

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM runs"), env.DB.prepare("DELETE FROM auth_sessions"), env.DB.prepare("DELETE FROM users")]);
});

const URL_RUNS = `${PROD}/api/runs`;

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

/** A valid run ending n seconds after T0 (2026-12-14 12:00 UTC). */
function run(n: number, over: Partial<Record<keyof RunWire, unknown>> = {}): RunWire {
  return {
    id: uuid(n),
    date: new Date(T0 + n * 1000).toISOString(),
    localDate: "2026-12-14",
    goalType: "words",
    goalAmount: 500,
    words: 512,
    won: true,
    ...over,
  } as RunWire;
}

interface Page {
  runs: RunWire[];
  next: string | null;
  serverTime: number;
  epoch: number;
}

const post = (cookie: string, body: unknown, now = T0, extra = {}) => call(req("POST", URL_RUNS, { cookie, body }), now, env, extra);
const get = async (cookie: string, query = "", now = T0) => call(req("GET", `${URL_RUNS}${query}`, { cookie }), now);
const getPage = async (cookie: string, query = "", now = T0) => (await (await get(cookie, query, now)).json()) as Page;

describe("POST /api/runs", () => {
  it("stores runs, and GET returns exactly what was sent", async () => {
    const cookie = await signIn();
    const runs = [run(1), run(2, { won: false, words: 0, goalType: "minutes", goalAmount: 15 })];
    const res = await post(cookie, { runs });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ inserted: 2, rejected: [] });
    const page = await getPage(cookie);
    expect(page.runs).toEqual(runs);
    expect(page.next).toBeNull();
    expect(page.serverTime).toBe(T0);
    const row = await env.DB.prepare("SELECT * FROM runs WHERE id = ?").bind(uuid(1)).first();
    expect(row).toMatchObject({ user_id: "1234567890", ended_at: T0 + 1000, local_date: "2026-12-14", won: 1, created_at: T0 });
  });

  it("is idempotent: sending the same runs again stores nothing new", async () => {
    const cookie = await signIn();
    await post(cookie, { runs: [run(1), run(2)] });
    const again = await post(cookie, { runs: [run(1), run(2), run(3), run(3)] }, T0 + DAY);
    expect(await again.json()).toEqual({ inserted: 1, rejected: [] });
    expect(await count("SELECT count(*) AS n FROM runs")).toBe(3);
    // The first copy wins, including when it was stored.
    expect(await count("SELECT count(*) AS n FROM runs WHERE created_at = ?", T0)).toBe(2);
  });

  it("keeps each person's runs apart, even with the same ids", async () => {
    const ada = await signIn();
    const bob = await signIn(PROD, claims({ sub: "999", email: "bob@example.com" }));
    await post(ada, { runs: [run(1), run(2)] });
    expect(await (await post(bob, { runs: [run(1, { words: 7 })] })).json()).toEqual({ inserted: 1, rejected: [] });
    expect((await getPage(ada)).runs.map((r) => r.words)).toEqual([512, 512]);
    expect((await getPage(bob)).runs).toEqual([run(1, { words: 7 })]);
  });

  it("rejects invalid runs one by one and stores the rest", async () => {
    const cookie = await signIn();
    const bad: [string, RunWire | Record<string, unknown>][] = [
      ["unknown key", { ...run(10), title: "secret" }],
      ["missing field", (({ won: _, ...r }) => r)(run(11))],
      ["goalType", run(12, { goalType: "pages" })],
      ["goalAmount 0", run(13, { goalAmount: 0 })],
      ["goalAmount fraction", run(14, { goalAmount: 1.5 })],
      ["words negative", run(15, { words: -1 })],
      ["words too many", run(16, { words: 1_000_001 })],
      ["words as string", run(17, { words: "5" })],
      ["won as number", run(18, { won: 1 })],
      ["date not ISO", run(19, { date: "2026-12-14 12:00" })],
      ["date without ms", run(20, { date: "2026-12-14T12:00:00Z" })],
      ["date before 2020", run(21, { date: "2019-12-31T23:59:59.000Z", localDate: "2019-12-31" })],
      ["date far ahead", run(22, { date: new Date(T0 + 3 * DAY).toISOString(), localDate: "2026-12-17" })],
      ["localDate two days off", run(23, { localDate: "2026-12-12" })],
      ["localDate impossible", run(24, { date: "2026-02-28T12:00:00.000Z", localDate: "2026-02-30" })],
      ["localDate format", run(25, { localDate: "14/12/2026" })],
    ];
    const ok = [run(1), run(2, { localDate: "2026-12-13" }), run(3, { localDate: "2026-12-15" }), run(4, { date: new Date(T0 + DAY).toISOString(), localDate: "2026-12-15" })];
    const res = await post(cookie, { runs: [...ok, ...bad.map(([, r]) => r)] });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { inserted: number; rejected: string[] };
    expect(body.inserted).toBe(ok.length);
    expect(body.rejected).toEqual(bad.map(([, r]) => r.id));
    expect((await getPage(cookie)).runs.map((r) => r.id)).toEqual(ok.map((r) => r.id));
  });

  it("refuses a malformed batch as a whole", async () => {
    const cookie = await signIn();
    for (const body of [[], "x", null, {}, { runs: [] }, { runs: "x" }, { runs: [run(1), null] }, { runs: [run(1), { ...run(2), id: "ABC" }] }, { runs: [42] }]) {
      const res = await post(cookie, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toEqual({ error: "bad_request" });
    }
    expect((await post(cookie, "{not json")).status).toBe(400);
    expect(await count("SELECT count(*) AS n FROM runs")).toBe(0);
  });

  it("caps the batch and the body", async () => {
    const cookie = await signIn();
    const many = Array.from({ length: 501 }, (_, i) => run(i + 1));
    const res = await post(cookie, { runs: many });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "too_large" });
    expect((await post(cookie, { runs: many.slice(0, 500) })).status).toBe(200);
    expect((await post(cookie, { runs: [run(1)], pad: "x".repeat(256 * 1024) })).status).toBe(413);
  });

  it("refuses runs past the account's quota and stores none of them", async () => {
    const cookie = await signIn();
    expect((await post(cookie, { runs: [run(1), run(2)] }, T0, { runQuota: 3 })).status).toBe(200);
    const res = await post(cookie, { runs: [run(3), run(4)] }, T0, { runQuota: 3 });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "quota_exceeded" });
    expect(await count("SELECT count(*) AS n FROM runs")).toBe(2);
  });

  it("goes through the CSRF guard and needs a session", async () => {
    const cookie = await signIn();
    expect((await call(req("POST", URL_RUNS, { cookie, body: { runs: [run(1)] }, origin: "https://evil.example" }))).status).toBe(403);
    expect((await call(req("POST", URL_RUNS, { cookie, body: { runs: [run(1)] }, contentType: "text/plain" }))).status).toBe(415);
    const res = await call(req("POST", URL_RUNS, { body: { runs: [run(1)] } }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "signed_out" });
    expect(await count("SELECT count(*) AS n FROM runs")).toBe(0);
  });
});

describe("GET /api/runs", () => {
  it("pages through everything in a stable order", async () => {
    const cookie = await signIn();
    for (let i = 0; i < 5; i++) {
      const batch = Array.from({ length: 500 }, (_, j) => run(i * 500 + j + 1));
      expect((await post(cookie, { runs: batch }, T0 + i)).status).toBe(200);
    }
    const seen: string[] = [];
    let query = "";
    const sizes: number[] = [];
    for (;;) {
      const page = await getPage(cookie, query);
      sizes.push(page.runs.length);
      seen.push(...page.runs.map((r) => r.id));
      if (!page.next) break;
      query = `?cursor=${encodeURIComponent(page.next)}`;
    }
    expect(sizes).toEqual([1000, 1000, 500]);
    expect(new Set(seen).size).toBe(2500);
  });

  it("returns only runs stored since `since` (server clock)", async () => {
    const cookie = await signIn();
    await post(cookie, { runs: [run(1)] }, T0);
    await post(cookie, { runs: [run(2)] }, T0 + 10_000);
    await post(cookie, { runs: [run(3)] }, T0 + 20_000);
    const page = await getPage(cookie, `?since=${T0 + 10_000}`, T0 + 30_000);
    expect(page.runs.map((r) => r.id)).toEqual([uuid(2), uuid(3)]);
    expect(page.serverTime).toBe(T0 + 30_000);
    // The writer's clock doesn't matter: a run "from 2021" stored now is still new.
    await post(cookie, { runs: [run(4, { date: "2021-06-01T08:00:00.000Z", localDate: "2021-06-01" })] }, T0 + 40_000);
    expect((await getPage(cookie, `?since=${T0 + 35_000}`, T0 + 50_000)).runs.map((r) => r.id)).toEqual([uuid(4)]);
  });

  it("answers bad parameters with 400", async () => {
    const cookie = await signIn();
    for (const q of ["?since=-1", "?since=abc", "?since=1.5", `?since=${T0 + 2 * DAY}`, "?cursor=x", "?cursor=123.ABCDEF00-0000-4000-8000-000000000001", "?cursor=123"]) {
      expect((await get(cookie, q)).status, q).toBe(400);
    }
    expect((await get(cookie, `?since=0&cursor=${T0}.${uuid(1)}`)).status).toBe(200);
  });

  it("sends the account's epoch, which changes when the account is made again", async () => {
    let cookie = await signIn();
    const first = await getPage(cookie);
    expect(first.epoch).toBe(T0);
    await call(req("DELETE", `${PROD}/api/me`, { cookie }));
    cookie = await signIn(PROD, claims({}, T0 + DAY), T0 + DAY);
    expect((await getPage(cookie, "", T0 + DAY)).epoch).toBe(T0 + DAY);
  });

  it("needs a session", async () => {
    const res = await call(req("GET", URL_RUNS));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "signed_out" });
  });
});
