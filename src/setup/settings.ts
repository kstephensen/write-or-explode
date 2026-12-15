import { KEYS } from "../lib/keys";

export type GoalType = "minutes" | "words";

export interface Settings {
  goalType: GoalType;
  minutes: number;
  words: number;
  graceSeconds: number;
  hardcore: boolean;
  hideText: boolean;
  title: string;
}

export const LIMITS = {
  minutes: { min: 1, max: 180 },
  words: { min: 50, max: 5000 },
  graceSeconds: { min: 3, max: 15 },
} as const;

export const DEFAULT_SETTINGS: Settings = {
  goalType: "minutes",
  minutes: 15,
  words: 500,
  graceSeconds: 5,
  hardcore: true,
  hideText: false,
  title: "",
};

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Coerce anything (e.g. parsed localStorage JSON) into valid Settings. */
export function normalizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  return {
    goalType: r.goalType === "words" ? "words" : r.goalType === "minutes" ? "minutes" : d.goalType,
    minutes: clampInt(r.minutes, LIMITS.minutes.min, LIMITS.minutes.max, d.minutes),
    words: clampInt(r.words, LIMITS.words.min, LIMITS.words.max, d.words),
    graceSeconds: clampInt(r.graceSeconds, LIMITS.graceSeconds.min, LIMITS.graceSeconds.max, d.graceSeconds),
    hardcore: typeof r.hardcore === "boolean" ? r.hardcore : d.hardcore,
    hideText: typeof r.hideText === "boolean" ? r.hideText : d.hideText,
    title: typeof r.title === "string" ? r.title.slice(0, 200) : d.title,
  };
}

export function goalAmount(s: Settings): number {
  return s.goalType === "minutes" ? s.minutes : s.words;
}

export function loadSettings(storage: Storage = localStorage): Settings {
  try {
    const raw = storage.getItem(KEYS.settings);
    return normalizeSettings(raw ? JSON.parse(raw) : {});
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings, storage: Storage = localStorage): void {
  try {
    storage.setItem(KEYS.settings, JSON.stringify(s));
  } catch {
    /* storage full or disabled: settings just won't persist */
  }
}
