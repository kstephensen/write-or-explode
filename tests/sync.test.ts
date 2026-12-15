import { beforeEach, describe, expect, it, vi } from "vitest";
import { validateRun, type RunWire } from "../shared/runs";
import type { AccountUser } from "../src/account/account";
import { loadHistory, mergeRuns, MAX_RECORDS, type SessionRecord } from "../src/stats/stats";
import { createSync, pendingRuns, PULL_OVERLAP_MS } from "../src/account/sync";

const ADA: AccountUser = { name: "Ada", email: "ada@example.com", picture: null, tag: "aaaaaaaaaaaaaaaa", drive: false };
const BOB: AccountUser = { name: "Bob", email: "bob@example.com", picture: null, tag: "bbbbbbbbbbbbbbbb", drive: false };
const T0 = Date.UTC(2026, 11, 14, 12);

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const wire = (n: number, over: Partial<RunWire> = {}): RunWire => ({
  id: uuid(n),
  date: new Date(T0 + n * 1000).toISOString(),
  localDate: "2026-12-14",
  goalType: "words",
  goalAmount: 100,
  words: 120,
  won: true,
  ...over,
});
const local = (n: number, over: Partial<SessionRecord> = {}): SessionRecord => ({ ...wire(n), ...over });

const setHistory = (h: unknown[]) => localStorage.setItem("woe.history", JSON.stringify(h));
const byId = (id: string) => loadHistory().find((r) => r.id === id);

type Reply = { status: number; body?: unknown } | "network";

/** A fake /api/runs with the server's behaviour, plus hooks to make it fail. */
function fakeServer(pageSize = 2) {
  const stored = new Map<string, { run: RunWire; at: number }>();
  let clock = T0;
  let epoch = T0 - 1000;
  const calls: { method: string; url: string; body?: { runs: RunWire[] } }[] = [];
  const overrides: { get?: Reply[]; post?: Reply[] } = {};
  const json = (status: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "https://writeorexplode.com");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url: url.pathname + url.search, body });
    const forced = (method === "GET" ? overrides.get : overrides.post)?.shift();
    if (forced === "network") throw new TypeError("Failed to fetch");
    if (forced) return json(forced.status, forced.body);
    clock += 1000;
    if (method === "POST") {
      const rejected: string[] = [];
      let inserted = 0;
      for (const r of body.runs as RunWire[]) {
        if (!validateRun(r, clock)) rejected.push(r.id);
        else if (!stored.has(r.id)) {
          stored.set(r.id, { run: r, at: clock });
          inserted++;
        }
      }
      return json(200, { inserted, rejected });
    }
    const since = Number(url.searchParams.get("since") ?? 0);
    const cursor = url.searchParams.get("cursor");
    const all = [...stored.values()].filter((s) => s.at >= since).sort((a, b) => a.at - b.at || (a.run.id < b.run.id ? -1 : 1));
    const start = cursor ? all.findIndex((s) => `${s.at}.${s.run.id}` === cursor) + 1 : 0;
    const page = all.slice(start, start + pageSize);
    const last = page.at(-1);
    const next = start + pageSize < all.length && last ? `${last.at}.${last.run.id}` : null;
    return json(200, { runs: page.map((s) => s.run), next, serverTime: clock, epoch });
  });

  return {
    fetch: fetch as unknown as typeof globalThis.fetch,
    calls,
    stored,
    overrides,
    put: (...runs: RunWire[]) => runs.forEach((r) => stored.set(r.id, { run: r, at: (clock += 1000) })),
    recreate: () => {
      stored.clear();
      epoch = clock;
    },
    posts: () => calls.filter((c) => c.method === "POST"),
    gets: () => calls.filter((c) => c.method === "GET"),
  };
}

function setup(user: AccountUser | null = ADA, pageSize = 2) {
  const server = fakeServer(pageSize);
  let who = user;
  const recheck = vi.fn(async () => {});
  const scheduled: (() => void)[] = [];
  const sync = createSync({ fetch: server.fetch, user: () => who, recheck, schedule: (fn) => scheduled.push(fn) });
  const changes = vi.fn();
  sync.onChange(changes);
  return {
    server,
    sync,
    recheck,
    changes,
    scheduled,
    signIn: (u: AccountUser | null) => {
      who = u;
      sync.accountChanged(u);
    },
    setUser: (u: AccountUser | null) => {
      who = u;
    },
  };
}

beforeEach(() => localStorage.clear());

describe("mergeRuns", () => {
  it("adds new runs as owned and synced, and marks local ones the account already has", () => {
    const mine = local(1, { owner: ADA.tag });
    const theirs = local(2, { owner: BOB.tag, words: 5 });
    const { list, added } = mergeRuns([mine, theirs], [wire(1), wire(2), wire(3)], ADA.tag);
    expect(added).toBe(1);
    expect(list).toHaveLength(3);
    expect(list.find((r) => r.id === uuid(1))).toMatchObject({ owner: ADA.tag, synced: true });
    expect(list.find((r) => r.id === uuid(2))).toEqual(theirs); // another account's run is left alone
    expect(list.find((r) => r.id === uuid(3))).toMatchObject({ owner: ADA.tag, synced: true, words: 120 });
  });
  it("doesn't touch rejected runs", () => {
    const { changed } = mergeRuns([local(1, { owner: ADA.tag, synced: "rejected" })], [], ADA.tag);
    expect(changed).toBe(false);
  });
});

describe("sync", () => {
  it("on sign-in takes this device's signed-out runs, pushes them, and pulls the account's", async () => {
    setHistory([local(1), local(2)]);
    const t = setup();
    t.server.put(wire(10), wire(11), wire(12));
    t.signIn(ADA);
    await t.sync.syncNow();

    expect(loadHistory().map((r) => r.id).sort()).toEqual([uuid(1), uuid(2), uuid(10), uuid(11), uuid(12)]);
    expect(loadHistory().every((r) => r.owner === ADA.tag && r.synced === true)).toBe(true);
    expect([...t.server.stored.keys()].sort()).toEqual([uuid(1), uuid(10), uuid(11), uuid(12), uuid(2)].sort());
    expect(t.server.posts()).toHaveLength(1);
    expect(t.server.posts()[0].body!.runs).toEqual([wire(1), wire(2)]); // only the wire fields
    expect(t.changes).toHaveBeenCalled();
    expect(t.sync.phase).toBe("synced");
  });

  it("follows pages and starts the next pull a little before the last one", async () => {
    const t = setup();
    t.server.put(wire(1), wire(2), wire(3), wire(4), wire(5));
    await t.sync.syncNow();
    expect(t.server.gets()).toHaveLength(3); // pages of 2
    expect(loadHistory()).toHaveLength(5);
    const state = JSON.parse(localStorage.getItem("woe.sync")!);
    const firstServerTime = T0 + 6000; // five puts, then the first GET
    expect(state.accounts[ADA.tag].since).toBe(firstServerTime - PULL_OVERLAP_MS);

    t.server.calls.length = 0;
    await t.sync.syncNow();
    expect(t.server.gets()[0].url).toContain(`since=${firstServerTime - PULL_OVERLAP_MS}`);
  });

  it("never uploads or shows another account's runs", async () => {
    setHistory([local(1, { owner: BOB.tag, synced: true }), local(2, { owner: BOB.tag }), local(3)]);
    const t = setup();
    await t.sync.syncNow();
    expect(t.server.posts()[0].body!.runs.map((r) => r.id)).toEqual([uuid(3)]);
    expect(t.sync.visibleHistory().map((r) => r.id)).toEqual([uuid(3)]);
    expect(byId(uuid(2))).toMatchObject({ owner: BOB.tag });
    expect(byId(uuid(2))!.synced).toBeUndefined();
    // Signed out, the device shows everything.
    t.setUser(null);
    expect(t.sync.visibleHistory()).toHaveLength(3);
  });

  it("keeps runs pending when the upload fails, and sends the same ids next time", async () => {
    const t = setup();
    t.server.overrides.post = [{ status: 500, body: { error: "internal" } }];
    const rec = t.sync.recordRun({ date: new Date(T0).toISOString(), goalType: "words", goalAmount: 100, words: 150, won: true });
    expect(rec.owner).toBe(ADA.tag);
    expect(t.scheduled).toHaveLength(1); // synced later, never inline
    t.scheduled[0]();
    await vi.waitFor(() => expect(t.sync.phase).toBe("failed"));
    expect(byId(rec.id)!.synced).toBeUndefined();
    expect(t.sync.statusText()).toBe("1 run waiting to sync");

    t.server.overrides.get = ["network"];
    await t.sync.syncNow();
    expect(byId(rec.id)!.synced).toBeUndefined();

    await t.sync.syncNow();
    expect(byId(rec.id)!.synced).toBe(true);
    const sent = t.server.posts().map((p) => p.body!.runs.map((r) => r.id));
    expect(sent).toEqual([[rec.id], [rec.id]]);
    expect(t.sync.statusText()).toBe("Stats synced");
  });

  it("marks runs the account refuses and never sends them again", async () => {
    setHistory([local(1, { owner: ADA.tag }), local(2, { owner: ADA.tag })]);
    const t = setup();
    t.server.overrides.post = [{ status: 200, body: { inserted: 1, rejected: [uuid(2)] } }];
    await t.sync.syncNow();
    expect(byId(uuid(1))!.synced).toBe(true);
    expect(byId(uuid(2))!.synced).toBe("rejected");
    t.server.calls.length = 0;
    await t.sync.syncNow();
    expect(t.server.posts()).toHaveLength(0);
  });

  it("doesn't send runs it knows the account would refuse", async () => {
    setHistory([local(1, { owner: ADA.tag, goalAmount: 0 }), { date: new Date(T0).toISOString(), won: true }]);
    const t = setup();
    await t.sync.syncNow();
    expect(t.server.posts()).toHaveLength(0);
  });

  it("on a 401 writes nothing and asks the account spot to check again", async () => {
    setHistory([local(1)]);
    const t = setup();
    t.server.overrides.get = [{ status: 401, body: { error: "signed_out" } }];
    const before = localStorage.getItem("woe.history");
    await t.sync.syncNow();
    expect(localStorage.getItem("woe.history")).toBe(before);
    expect(t.recheck).toHaveBeenCalledTimes(1);

    t.server.overrides.post = [{ status: 401, body: { error: "signed_out" } }];
    await t.sync.syncNow();
    expect(byId(uuid(1))!.synced).toBeUndefined();
    expect(t.recheck).toHaveBeenCalledTimes(1); // not again within a minute
  });

  it("drops the results when the person signs out mid-sync", async () => {
    setHistory([local(1)]);
    const t = setup();
    t.server.put(wire(9));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const inner = t.server.fetch;
    let user: AccountUser | null = ADA;
    const sync = createSync({
      fetch: (async (i: RequestInfo | URL, init?: RequestInit) => {
        await gate;
        return inner(i, init);
      }) as typeof fetch,
      user: () => user,
      recheck: t.recheck,
    });
    const done = sync.syncNow();
    user = null;
    sync.accountChanged(null);
    release();
    await done;
    expect(loadHistory()).toEqual([local(1)]);
    expect(localStorage.getItem("woe.sync")).toBeNull();
  });

  it("starts over when the account was deleted and made again", async () => {
    const t = setup();
    t.sync.recordRun({ date: new Date(T0).toISOString(), goalType: "words", goalAmount: 100, words: 150, won: true });
    await t.sync.syncNow();
    expect(t.server.stored.size).toBe(1);
    t.server.recreate();
    t.server.calls.length = 0;
    await t.sync.syncNow();
    expect(t.server.gets()[0].url).not.toContain("since=0");
    expect(t.server.gets()[1].url).toContain("since=0");
    expect(t.server.stored.size).toBe(1); // uploaded again
  });

  it("uploads in batches of 500", async () => {
    setHistory(Array.from({ length: 1200 }, (_, i) => local(i + 1)));
    const t = setup();
    await t.sync.syncNow();
    expect(t.server.posts().map((p) => p.body!.runs.length)).toEqual([500, 500, 200]);
    expect(loadHistory().every((r) => r.synced === true)).toBe(true);
  });

  it("keeps the newest runs when the account has more than the device keeps", async () => {
    const t = setup(ADA, 1000);
    t.server.put(...Array.from({ length: MAX_RECORDS + 3 }, (_, i) => wire(i + 1)));
    await t.sync.syncNow();
    const h = loadHistory();
    expect(h).toHaveLength(MAX_RECORDS);
    expect(h[0].id).toBe(uuid(4));
  });

  it("runs one sync at a time, with one more pass if asked meanwhile", async () => {
    const t = setup();
    const a = t.sync.syncNow();
    const b = t.sync.syncNow();
    const c = t.sync.syncNow();
    await Promise.all([a, b, c]);
    expect(t.server.gets()).toHaveLength(2);
  });

  it("does nothing while signed out", async () => {
    const t = setup(null);
    const rec = t.sync.recordRun({ date: new Date(T0).toISOString(), goalType: "words", goalAmount: 100, words: 150, won: false });
    await t.sync.syncNow();
    expect(t.server.calls).toHaveLength(0);
    expect(t.scheduled).toHaveLength(0);
    expect(rec.owner).toBeUndefined();
    expect(t.sync.statusText()).toBeNull();
  });

  it("stops pushing once the account is full", async () => {
    setHistory([local(1, { owner: ADA.tag })]);
    const t = setup();
    t.server.overrides.post = [{ status: 403, body: { error: "quota_exceeded" } }];
    await t.sync.syncNow();
    await t.sync.syncNow();
    expect(t.server.posts()).toHaveLength(1);
    expect(t.sync.statusText()).toBe("1 run waiting to sync");
  });

  it("counts only valid pending runs of this account", () => {
    const h = [local(2, { owner: ADA.tag }), local(1, { owner: ADA.tag }), local(3, { owner: ADA.tag, synced: true }), local(4, { owner: BOB.tag }), local(5, { owner: ADA.tag, localDate: "bad" })];
    expect(pendingRuns(h, ADA.tag).map((r) => r.id)).toEqual([uuid(1), uuid(2)]);
  });
});
