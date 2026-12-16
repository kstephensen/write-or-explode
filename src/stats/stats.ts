import { newId, stableId } from "./ids";
import type { GoalType } from "../../shared/prefs";
import { readJSON, writeJSON } from "../lib/storage";
import { isoDate } from "../lib/text";
import { KEYS } from "../lib/keys";

export interface SessionRecord {
  /** UUID. Records saved before ids existed get a stable one the first time they're loaded. */
  id: string;
  /** ISO timestamp */
  date: string;
  /** YYYY-MM-DD: the writer's local date when the run ended. Streaks count this day. */
  localDate: string;
  goalType: GoalType;
  goalAmount: number;
  words: number;
  won: boolean;
  /** Local only: the account tag this run belongs to. Absent: recorded while signed out. */
  owner?: string;
  /** Local only: stored on the owner's account (true), or refused by it ("rejected", never retried). */
  synced?: true | "rejected";
}

/** What a finished run hands to recordSession: the id and local date are filled in. */
export type NewSessionRecord = Omit<SessionRecord, "id" | "localDate" | "synced">;

export const MAX_RECORDS = 2000;

function isRecord(r: unknown): r is Record<string, unknown> & { date: string } {
  return typeof r === "object" && r !== null && !Array.isArray(r) && typeof (r as { date?: unknown }).date === "string";
}

/**
 * The saved history. Records from before ids existed get a stable id (derived from their
 * contents) and their local date, and the list is saved back once.
 */
export function loadHistory(storage?: Storage): SessionRecord[] {
  const h = readJSON<unknown>(KEYS.history, [], storage);
  if (!Array.isArray(h)) return [];
  let changed = false;
  const list = h.filter(isRecord).map((r) => {
    if (typeof r.id === "string" && typeof r.localDate === "string") return r as unknown as SessionRecord;
    changed = true;
    const id = typeof r.id === "string" ? r.id : stableId([r.date, r.goalType, r.goalAmount, r.words, r.won].join("|"));
    const localDate = typeof r.localDate === "string" ? r.localDate : isoDate(new Date(r.date));
    return { ...r, id, localDate } as unknown as SessionRecord;
  });
  if (changed) writeJSON(KEYS.history, list, storage);
  return list;
}

/** Save the whole history: sorted by date, newest MAX_RECORDS kept. */
export function saveHistory(list: SessionRecord[], storage?: Storage): boolean {
  const sorted = [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return writeJSON(KEYS.history, sorted.slice(-MAX_RECORDS), storage);
}

export function recordSession(rec: NewSessionRecord, storage?: Storage): SessionRecord {
  const full: SessionRecord = { ...rec, id: newId(), localDate: isoDate(new Date(rec.date)) };
  if (full.owner === undefined) delete full.owner;
  const h = loadHistory(storage);
  h.push(full);
  writeJSON(KEYS.history, h.slice(-MAX_RECORDS), storage);
  return full;
}

/** The day a run counts for: the writer's local date. */
export function runDay(r: Pick<SessionRecord, "date" | "localDate">): string {
  return r.localDate || isoDate(new Date(r.date));
}

function addDays(d: Date, n: number): Date {
  const c = new Date(d);
  c.setDate(c.getDate() + n);
  return c;
}

/**
 * Consecutive local days with at least one won session, ending today. If
 * nothing is won yet today, the streak still counts up to yesterday.
 */
export function currentStreak(history: SessionRecord[], now: Date = new Date()): number {
  const days = new Set(history.filter((r) => r.won).map(runDay));
  let day = days.has(isoDate(now)) ? now : addDays(now, -1);
  let streak = 0;
  while (days.has(isoDate(day))) {
    streak++;
    day = addDays(day, -1);
  }
  return streak;
}

/** Monday 00:00 local of the week containing `now`. */
export function startOfWeek(now: Date = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const offset = (d.getDay() + 6) % 7; // Mon=0 … Sun=6
  return addDays(d, -offset);
}

/** Words kept this week (by the writer's local date): from won sessions only (lost drafts were deleted). */
export function wordsThisWeek(history: SessionRecord[], now: Date = new Date()): number {
  const start = isoDate(startOfWeek(now));
  const today = isoDate(now);
  return history
    .filter((r) => r.won && runDay(r) >= start && runDay(r) <= today)
    .reduce((sum, r) => sum + (r.words || 0), 0);
}

/** One day's runs: words kept (from finished drafts), and how many drafts were finished or exploded. */
export interface DayTotal {
  words: number;
  finished: number;
  exploded: number;
}

/** Every day with at least one run, by the writer's local date. */
export function dailyTotals(history: SessionRecord[]): Map<string, DayTotal> {
  const days = new Map<string, DayTotal>();
  for (const r of history) {
    const key = runDay(r);
    const t = days.get(key) ?? { words: 0, finished: 0, exploded: 0 };
    if (r.won) {
      t.words += r.words || 0;
      t.finished++;
    } else t.exploded++;
    days.set(key, t);
  }
  return days;
}

/** The local date for a YYYY-MM-DD day, at midnight. */
function parseDay(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** The most consecutive local days with at least one finished draft, ever. */
export function longestStreak(history: SessionRecord[]): number {
  const days = [...new Set(history.filter((r) => r.won).map(runDay))].sort();
  let best = 0;
  let run = 0;
  let prev = "";
  for (const day of days) {
    run = prev && isoDate(addDays(parseDay(prev), 1)) === day ? run + 1 : 1;
    best = Math.max(best, run);
    prev = day;
  }
  return best;
}

/** Shade steps for a day's words kept: 0, then under 250, 500, 1,000, and 1,000 or more (250 words is about a page). */
export const LEVELS = [250, 500, 1000] as const;

export function level(words: number): 0 | 1 | 2 | 3 | 4 {
  if (words <= 0) return 0;
  const i = LEVELS.findIndex((n) => words < n);
  return (i === -1 ? 4 : i + 1) as 1 | 2 | 3 | 4;
}

export interface ChartCell extends DayTotal {
  /** YYYY-MM-DD */
  day: string;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface ChartData {
  /** Oldest first. Each week runs Monday to Sunday; the last one stops at today. */
  weeks: ChartCell[][];
  /** A month's short name over the first week that starts in it. */
  months: { week: number; label: string }[];
  today: string;
  currentStreak: number;
  longestStreak: number;
  /** Totals over the weeks shown. */
  words: number;
  finished: number;
  exploded: number;
  /** The day with the most words kept in the weeks shown, if any. A tie goes to the most recent day. */
  best: { day: string; words: number } | null;
}

/** Everything the streak card shows: the last `weeks` weeks, ending with this one. */
export function chartData(history: SessionRecord[], now: Date = new Date(), weeks = 26): ChartData {
  const totals = dailyTotals(history);
  const today = isoDate(now);
  const start = addDays(startOfWeek(now), -7 * (weeks - 1));
  const data: ChartData = {
    weeks: [],
    months: [],
    today,
    currentStreak: currentStreak(history, now),
    longestStreak: longestStreak(history),
    words: 0,
    finished: 0,
    exploded: 0,
    best: null,
  };
  for (let w = 0; w < weeks; w++) {
    const monday = addDays(start, 7 * w);
    if (w > 0 && monday.getMonth() !== addDays(monday, -7).getMonth()) {
      data.months.push({ week: w, label: monday.toLocaleDateString(undefined, { month: "short" }) });
    }
    const week: ChartCell[] = [];
    for (let d = 0; d < 7; d++) {
      const day = isoDate(addDays(monday, d));
      if (day > today) break;
      const t = totals.get(day) ?? { words: 0, finished: 0, exploded: 0 };
      week.push({ day, ...t, level: level(t.words) });
      data.words += t.words;
      data.finished += t.finished;
      data.exploded += t.exploded;
      if (t.words > 0 && (!data.best || t.words >= data.best.words)) data.best = { day, words: t.words };
    }
    data.weeks.push(week);
  }
  return data;
}

/** A run as it comes from the account (shared/runs.ts RunWire). */
type RemoteRun = Pick<SessionRecord, "id" | "date" | "localDate" | "goalType" | "goalAmount" | "words" | "won">;

/**
 * Union of the local history and runs pulled from `owner`'s account, by id. Pulled runs that
 * are new here are added as owned and synced. A local run of `owner` that the account already
 * has is marked synced. Local runs win otherwise: nothing local is changed or dropped.
 */
export function mergeRuns(local: SessionRecord[], remote: RemoteRun[], owner: string): { list: SessionRecord[]; added: number; changed: boolean } {
  const byId = new Map(local.map((r) => [r.id, r] as const));
  const list = [...local];
  let added = 0;
  let changed = false;
  for (const run of remote) {
    const mine = byId.get(run.id);
    if (!mine) {
      const rec: SessionRecord = { ...run, owner, synced: true };
      list.push(rec);
      byId.set(run.id, rec);
      added++;
      changed = true;
    } else if (mine.owner === owner && mine.synced !== true) {
      mine.synced = true;
      changed = true;
    }
  }
  return { list, added, changed };
}
