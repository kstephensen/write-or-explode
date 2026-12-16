/** The personal dictionary: words added from the Fix typos review, kept in localStorage (and synced when signed in). */
import { KEYS } from "../lib/keys";
import { wordEdited } from "../lib/prefsEvents";
import { readJSON, writeJSON } from "../lib/storage";

export function loadPersonalWords(storage?: Storage): string[] {
  const words = readJSON<unknown>(KEYS.dictionary, [], storage);
  return Array.isArray(words) ? words.filter((w): w is string => typeof w === "string") : [];
}

export function addPersonalWord(word: string, storage?: Storage): void {
  const words = loadPersonalWords(storage);
  if (!words.includes(word)) writeJSON(KEYS.dictionary, [...words, word], storage);
  wordEdited(word, "add");
}

export function removePersonalWord(word: string, storage?: Storage): void {
  writeJSON(KEYS.dictionary, loadPersonalWords(storage).filter((w) => w !== word), storage);
  wordEdited(word, "remove");
}

/** Replace the whole dictionary (the account's copy arrived). Returns what changed. */
export function replacePersonalWords(words: string[], storage?: Storage): { added: string[]; removed: string[] } {
  const before = new Set(loadPersonalWords(storage));
  const after = new Set(words);
  writeJSON(KEYS.dictionary, [...after], storage);
  return { added: [...after].filter((w) => !before.has(w)), removed: [...before].filter((w) => !after.has(w)) };
}
