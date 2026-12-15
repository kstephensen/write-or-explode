/** localStorage helpers that never throw (private mode, quota, disabled storage). */

import { wordCount } from "./text";

export function readJSON<T>(key: string, fallback: T, storage: Storage = localStorage): T {
  try {
    const raw = storage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeJSON(key: string, value: unknown, storage: Storage = localStorage): boolean {
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function remove(key: string, storage: Storage = localStorage): void {
  try {
    storage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/**
 * One-time move of data saved under the app's old name ("Forward") to the
 * current keys, so existing settings, drafts and history carry over.
 */
export function migrateLegacyKeys(storage: Storage = localStorage): void {
  try {
    for (const name of ["settings", "completedDraft", "driveFolderId", "history"]) {
      const old = storage.getItem(`forward.${name}`);
      if (old !== null && storage.getItem(`woe.${name}`) === null) storage.setItem(`woe.${name}`, old);
      storage.removeItem(`forward.${name}`);
    }
  } catch {
    /* storage unavailable */
  }
}

// ---------- Completed draft (the safety net) ----------

export interface CompletedDraft {
  text: string;
  title: string;
  /** ISO timestamp */
  completedAt: string;
  elapsedMs: number;
  /** Words at the moment the challenge ended. Edits on the Done screen don't change it. */
  words: number;
}

const DRAFT_KEY = "woe.completedDraft";

/**
 * Only completed drafts are ever stored. A draft in progress lives in memory
 * only: losing it is the point.
 */
export function saveCompletedDraft(d: CompletedDraft, storage?: Storage): boolean {
  return writeJSON(DRAFT_KEY, d, storage);
}

export function loadCompletedDraft(storage?: Storage): CompletedDraft | null {
  const d = readJSON<Partial<CompletedDraft> | null>(DRAFT_KEY, null, storage);
  if (!d || typeof d.text !== "string") return null;
  return {
    text: d.text,
    title: typeof d.title === "string" ? d.title : "",
    completedAt: typeof d.completedAt === "string" ? d.completedAt : new Date().toISOString(),
    elapsedMs: typeof d.elapsedMs === "number" ? d.elapsedMs : 0,
    // Drafts saved before this field existed: best guess is the text as it is now.
    words: typeof d.words === "number" ? d.words : wordCount(d.text),
  };
}

export function clearCompletedDraft(storage?: Storage): void {
  remove(DRAFT_KEY, storage);
}

// ---------- Personal dictionary ----------

const DICTIONARY_KEY = "woe.dictionary";

export function loadPersonalWords(storage?: Storage): string[] {
  const words = readJSON<unknown>(DICTIONARY_KEY, [], storage);
  return Array.isArray(words) ? words.filter((w): w is string => typeof w === "string") : [];
}

export function addPersonalWord(word: string, storage?: Storage): void {
  const words = loadPersonalWords(storage);
  if (!words.includes(word)) writeJSON(DICTIONARY_KEY, [...words, word], storage);
}

export function removePersonalWord(word: string, storage?: Storage): void {
  writeJSON(DICTIONARY_KEY, loadPersonalWords(storage).filter((w) => w !== word), storage);
}
