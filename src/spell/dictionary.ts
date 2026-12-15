/** The personal dictionary: words added from the Fix typos review, kept in localStorage. */
import { KEYS } from "../lib/keys";
import { readJSON, writeJSON } from "../lib/storage";

export function loadPersonalWords(storage?: Storage): string[] {
  const words = readJSON<unknown>(KEYS.dictionary, [], storage);
  return Array.isArray(words) ? words.filter((w): w is string => typeof w === "string") : [];
}

export function addPersonalWord(word: string, storage?: Storage): void {
  const words = loadPersonalWords(storage);
  if (!words.includes(word)) writeJSON(KEYS.dictionary, [...words, word], storage);
}

export function removePersonalWord(word: string, storage?: Storage): void {
  writeJSON(KEYS.dictionary, loadPersonalWords(storage).filter((w) => w !== word), storage);
}
