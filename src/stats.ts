import type { GoalType } from "./settings";
import { readJSON, writeJSON } from "./storage";
import { isoDate } from "./text";

export interface SessionRecord {
  /** ISO timestamp */
  date: string;
  goalType: GoalType;
  goalAmount: number;
  words: number;
  won: boolean;
}

const KEY = "forward.history";
const MAX_RECORDS = 2000;

export function loadHistory(storage?: Storage): SessionRecord[] {
  const h = readJSON<unknown>(KEY, [], storage);
  return Array.isArray(h) ? (h.filter((r) => r && typeof r.date === "string") as SessionRecord[]) : [];
}

export function recordSession(rec: SessionRecord, storage?: Storage): void {
  const h = loadHistory(storage);
  h.push(rec);
  writeJSON(KEY, h.slice(-MAX_RECORDS), storage);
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
  const days = new Set(history.filter((r) => r.won).map((r) => isoDate(new Date(r.date))));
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

/** Words kept this week: from won sessions only (lost drafts were deleted). */
export function wordsThisWeek(history: SessionRecord[], now: Date = new Date()): number {
  const start = startOfWeek(now).getTime();
  return history
    .filter((r) => r.won && new Date(r.date).getTime() >= start && new Date(r.date).getTime() <= now.getTime())
    .reduce((sum, r) => sum + (r.words || 0), 0);
}
