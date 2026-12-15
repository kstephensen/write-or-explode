/**
 * Stats sync: the session history (woe.history) follows a signed-in person across devices.
 *
 * Each run carries `owner` (the account tag) and `synced`. Runs recorded while signed out have no
 * owner, and the next account to sign in on this device takes them. A run never uploads to an
 * account other than its owner, so two people sharing a browser don't mix their stats.
 *
 * A sync pulls what the account has (since the last pull, by the server's clock), merges it in by
 * id, then pushes this device's unsynced runs. Anything that fails is simply tried again on the
 * next sync: sign-in, page load, a finished run, or coming back online. Nothing here ever blocks
 * or delays writing.
 */
import { RUN_LIMITS, validateRun, type RunWire } from "../../shared/runs";
import { currentUser, onAccountChange, recheckAccount, refreshAccountMenuNote, setAccountMenuNote, type AccountUser } from "./account";
import { loadHistory, mergeRuns, recordSession, saveHistory, type NewSessionRecord, type SessionRecord } from "../stats/stats";
import { readJSON, writeJSON } from "../lib/storage";
import { KEYS } from "../lib/keys";

/** Pull again from a little before the last pull, in case the server's clocks differ or a write landed late. */
export const PULL_OVERLAP_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 10_000;
/** Don't ask /api/me again more often than this after a 401 (avoids a loop if the two ever disagree). */
const RECHECK_EVERY_MS = 60_000;

interface AccountState {
  epoch?: number;
  since?: number;
}

interface SyncState {
  v: 1;
  accounts: Record<string, AccountState>;
}

export type SyncPhase = "idle" | "syncing" | "synced" | "failed";

export interface SyncDeps {
  fetch?: typeof fetch;
  storage?: Storage;
  user?: () => AccountUser | null;
  recheck?: () => Promise<void>;
  now?: () => number;
  schedule?: (fn: () => void) => void;
}

export function toWire(r: SessionRecord): RunWire {
  return { id: r.id, date: r.date, localDate: r.localDate, goalType: r.goalType, goalAmount: r.goalAmount, words: r.words, won: r.won };
}

/** Runs of `tag` that the account doesn't have yet (and that it would accept), oldest first. */
export function pendingRuns(history: SessionRecord[], tag: string): SessionRecord[] {
  return history.filter((r) => r.owner === tag && !r.synced && validateRun(toWire(r)) !== null).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

class Stop extends Error {
  constructor(readonly reason: "failed" | "signedOut" | "stale") {
    super(reason);
  }
}

export function createSync(deps: SyncDeps = {}) {
  const fetchImpl = deps.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const storage = deps.storage;
  const getUser = deps.user ?? currentUser;
  const recheck = deps.recheck ?? recheckAccount;
  const now = deps.now ?? Date.now;
  const schedule = deps.schedule ?? ((fn: () => void) => void setTimeout(fn, 0));

  let generation = 0;
  let running: Promise<void> | null = null;
  let again = false;
  let phase: SyncPhase = "idle";
  let quotaHit = false;
  let lastRecheck = -Infinity;
  const changeListeners = new Set<() => void>();
  const statusListeners = new Set<() => void>();

  const setPhase = (p: SyncPhase) => {
    phase = p;
    statusListeners.forEach((cb) => cb());
  };
  const changed = () => changeListeners.forEach((cb) => cb());

  function loadState(): SyncState {
    const s = readJSON<Partial<SyncState> | null>(KEYS.sync, null, storage);
    return s && s.v === 1 && s.accounts && typeof s.accounts === "object" ? (s as SyncState) : { v: 1, accounts: {} };
  }

  async function api(method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetchImpl(path, {
        method,
        credentials: "same-origin",
        headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl.signal,
      });
      let parsed: unknown;
      if ((res.headers.get("Content-Type") ?? "").includes("application/json")) parsed = await res.json().catch(() => undefined);
      return { status: res.status, body: parsed };
    } catch {
      throw new Stop("failed");
    } finally {
      clearTimeout(timer);
    }
  }

  function check(status: number, body: unknown): void {
    if (status === 401 && (body as { error?: unknown } | undefined)?.error === "signed_out") throw new Stop("signedOut");
    if (status !== 200 || typeof body !== "object" || body === null) throw new Stop("failed");
  }

  async function pass(tag: string, gen: number): Promise<void> {
    const live = () => {
      if (generation !== gen || getUser()?.tag !== tag) throw new Stop("stale");
    };

    // 1. Pull everything stored since the last pull (from the start if the account was made again).
    const state = loadState();
    const prev = state.accounts[tag] ?? {};
    let since = typeof prev.since === "number" ? prev.since : 0;
    const pulled: RunWire[] = [];
    let cursor: string | null = null;
    let first: { serverTime: number; epoch: number } | null = null;
    for (;;) {
      const q = new URLSearchParams({ since: String(since) });
      if (cursor) q.set("cursor", cursor);
      const res = await api("GET", `/api/runs?${q}`);
      live();
      check(res.status, res.body);
      const page = res.body as { runs?: unknown; next?: unknown; serverTime?: unknown; epoch?: unknown };
      if (!Array.isArray(page.runs) || typeof page.serverTime !== "number" || typeof page.epoch !== "number") throw new Stop("failed");
      if (!first) {
        first = { serverTime: page.serverTime, epoch: page.epoch };
        if (since > 0 && prev.epoch !== undefined && prev.epoch !== page.epoch) {
          // The account was deleted and made again: start over, and trust no "synced" marks.
          since = 0;
          first = null;
          continue;
        }
      }
      for (const r of page.runs) {
        const run = validateRun(r);
        if (run) pulled.push(run);
      }
      if (typeof page.next !== "string" || !page.next) break;
      cursor = page.next;
    }

    // Merge, on a fresh read: another tab may have written meanwhile.
    live();
    const history = loadHistory(storage);
    let dirty = false;
    for (const r of history) {
      if (r.owner === undefined) {
        r.owner = tag; // signing in takes the runs recorded on this device while signed out
        dirty = true;
      }
      if (since === 0 && r.owner === tag && r.synced === true) {
        delete r.synced; // a full pull marks again what the account really has
        dirty = true;
      }
    }
    const merged = mergeRuns(history, pulled, tag);
    if (dirty || merged.changed) saveHistory(merged.list, storage);
    state.accounts[tag] = { epoch: first!.epoch, since: Math.max(0, first!.serverTime - PULL_OVERLAP_MS) };
    writeJSON(KEYS.sync, state, storage);
    if (merged.added > 0) changed();

    // 2. Push this device's runs that the account doesn't have yet.
    if (quotaHit) return;
    const pending = pendingRuns(loadHistory(storage), tag);
    for (let i = 0; i < pending.length; i += RUN_LIMITS.batch) {
      const chunk = pending.slice(i, i + RUN_LIMITS.batch);
      const res = await api("POST", "/api/runs", { runs: chunk.map(toWire) });
      live();
      if (res.status === 403 && (res.body as { error?: unknown } | undefined)?.error === "quota_exceeded") {
        quotaHit = true;
        throw new Stop("failed");
      }
      check(res.status, res.body);
      const rejected = new Set(Array.isArray((res.body as { rejected?: unknown }).rejected) ? ((res.body as { rejected: unknown[] }).rejected as unknown[]) : []);
      const sent = new Set(chunk.map((r) => r.id));
      const h = loadHistory(storage);
      for (const r of h) {
        if (r.owner !== tag || !sent.has(r.id)) continue;
        r.synced = rejected.has(r.id) ? "rejected" : true;
      }
      saveHistory(h, storage);
    }
  }

  async function run(): Promise<void> {
    do {
      again = false;
      const user = getUser();
      if (!user) return;
      const gen = generation;
      setPhase("syncing");
      try {
        await pass(user.tag, gen);
        if (generation === gen) setPhase("synced");
      } catch (e) {
        const reason = e instanceof Stop ? e.reason : "failed";
        if (reason === "stale") continue;
        setPhase("failed");
        if (reason === "signedOut" && now() - lastRecheck > RECHECK_EVERY_MS) {
          lastRecheck = now();
          void recheck();
        }
        if (!(e instanceof Stop)) console.error("Stats sync failed:", e instanceof Error ? e.message : String(e));
      }
    } while (again);
  }

  /** Sync now (or once more after the sync in flight). Never throws. */
  function syncNow(): Promise<void> {
    if (running) {
      again = true;
      return running;
    }
    running = run().finally(() => {
      running = null;
    });
    return running;
  }

  /** Record a finished or exploded run, then sync it in the background when signed in. */
  function recordRun(rec: Omit<NewSessionRecord, "owner">): SessionRecord {
    const user = getUser();
    const saved = recordSession(user ? { ...rec, owner: user.tag } : rec, storage);
    if (user) schedule(() => void syncNow());
    return saved;
  }

  /** The runs the start page counts: signed in, your own and this device's signed-out ones; signed out, everything here. */
  function visibleHistory(): SessionRecord[] {
    const history = loadHistory(storage);
    const user = getUser();
    return user ? history.filter((r) => r.owner === undefined || r.owner === user.tag) : history;
  }

  /** A short line for the account menu, or null. */
  function statusText(): string | null {
    const user = getUser();
    if (!user) return null;
    const n = pendingRuns(loadHistory(storage), user.tag).length;
    if (n > 0 && phase !== "syncing") return `${n.toLocaleString()} ${n === 1 ? "run" : "runs"} waiting to sync`;
    if (phase === "syncing") return "Syncing stats…";
    if (phase === "synced") return "Stats synced";
    return null;
  }

  /** The signed-in account changed (sign in, sign out, deleted, session ended). */
  function accountChanged(u: AccountUser | null): void {
    generation++;
    quotaHit = false;
    setPhase("idle");
    changed(); // what the start page counts depends on who's signed in
    if (u) void syncNow();
  }

  return {
    syncNow,
    recordRun,
    visibleHistory,
    statusText,
    accountChanged,
    onChange: (cb: () => void) => changeListeners.add(cb),
    onStatus: (cb: () => void) => statusListeners.add(cb),
    get phase() {
      return phase;
    },
  };
}

export type Sync = ReturnType<typeof createSync>;

let sync: Sync | null = null;

function instance(): Sync {
  return (sync ??= createSync());
}

/** Wire sync to the account spot. `onChange` re-renders the start page's stats. */
export function initSync(opts: { onChange: () => void }): Sync {
  const s = instance();
  s.onChange(opts.onChange);
  setAccountMenuNote(() => s.statusText());
  s.onStatus(refreshAccountMenuNote);
  onAccountChange((u) => s.accountChanged(u));
  window.addEventListener("online", () => {
    if (currentUser()) void s.syncNow();
  });
  return s;
}

export const recordRun = (rec: Omit<NewSessionRecord, "owner">) => instance().recordRun(rec);
export const visibleHistory = () => instance().visibleHistory();
