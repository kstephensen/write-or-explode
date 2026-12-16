/**
 * Synced preferences (settings, export format, Drive folder) and personal dictionary words:
 * the wire format and its validation, shared by the browser (src/account/prefsSync.ts) and the
 * Worker (worker/prefs.ts). The prompt (title) is never part of it.
 */

export type GoalType = "minutes" | "words";

export const LIMITS = {
  minutes: { min: 1, max: 180 },
  words: { min: 50, max: 5000 },
  graceSeconds: { min: 3, max: 15 },
} as const;

export interface DriveFolderWire {
  id: string;
  name: string;
}

export interface PrefsWire {
  goalType: GoalType;
  minutes: number;
  words: number;
  graceSeconds: number;
  hardcore: boolean;
  hideText: boolean;
  downloadFormat: "md" | "txt";
  driveFolder: DriveFolderWire | null;
}

/** PUT /api/prefs body. Either part may be left out. */
export interface PrefsPut {
  prefs?: PrefsWire;
  words?: { add: string[]; remove: string[] };
}

export const PREFS_LIMITS = {
  /** dictionary words stored per account */
  words: 5000,
  /** word adds plus removes per PUT */
  wordOps: 500,
  /** PUT body */
  bodyBytes: 64 * 1024,
} as const;

const PREFS_KEYS = ["goalType", "minutes", "words", "graceSeconds", "hardcore", "hideText", "downloadFormat", "driveFolder"] as const;
const DRIVE_ID = /^[A-Za-z0-9_-]{1,200}$/;
/** A dictionary word: 1–64 characters, no whitespace or control characters. */
const WORD = /^[^\s\p{C}]{1,64}$/u;

function isInt(v: unknown, range: { min: number; max: number }): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= range.min && v <= range.max;
}

function exactKeys(r: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(r);
  return own.length === keys.length && keys.every((k) => Object.hasOwn(r, k));
}

/** The prefs, if valid, else null. Strict: exactly the PrefsWire keys, nothing else. */
export function validatePrefs(v: unknown): PrefsWire | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  if (!exactKeys(r, PREFS_KEYS)) return null;
  if (r.goalType !== "minutes" && r.goalType !== "words") return null;
  if (!isInt(r.minutes, LIMITS.minutes) || !isInt(r.words, LIMITS.words) || !isInt(r.graceSeconds, LIMITS.graceSeconds)) return null;
  if (typeof r.hardcore !== "boolean" || typeof r.hideText !== "boolean") return null;
  if (r.downloadFormat !== "md" && r.downloadFormat !== "txt") return null;
  let driveFolder: DriveFolderWire | null = null;
  if (r.driveFolder !== null) {
    const f = r.driveFolder as Record<string, unknown>;
    if (typeof f !== "object" || Array.isArray(f) || !exactKeys(f, ["id", "name"])) return null;
    if (typeof f.id !== "string" || !DRIVE_ID.test(f.id)) return null;
    if (typeof f.name !== "string" || f.name.length < 1 || f.name.length > 255) return null;
    driveFolder = { id: f.id, name: f.name };
  }
  return {
    goalType: r.goalType,
    minutes: r.minutes,
    words: r.words,
    graceSeconds: r.graceSeconds,
    hardcore: r.hardcore,
    hideText: r.hideText,
    downloadFormat: r.downloadFormat,
    driveFolder,
  };
}

export function validateWord(w: unknown): w is string {
  return typeof w === "string" && WORD.test(w);
}
