import nspell from "nspell";
import { findWords } from "./tokens";
import { rankSuggestions } from "./rank";

export interface Occurrence {
  start: number;
  end: number;
}

/** One misspelling, grouped across the draft (case-insensitive). */
export interface Typo {
  /** Lowercase key shared by every occurrence. */
  key: string;
  /** The word as first written. */
  word: string;
  occurrences: Occurrence[];
}

export interface Checker {
  isWord(word: string): boolean;
  /** Ranked suggestions (memoised). */
  suggest(word: string): string[];
  add(word: string): void;
  remove(word: string): void;
  /** Misspellings in `text`, in order of first appearance. */
  findTypos(text: string): Typo[];
}

export function createChecker(aff: string, dic: string, personal: string[] = []): Checker {
  const spell = nspell(aff, dic);
  personal.forEach((w) => spell.add(w));
  const cache = new Map<string, string[]>();

  const isWord = (w: string): boolean => {
    if (spell.correct(w)) return true;
    // Curly apostrophes are checked as straight ones.
    if (/’/.test(w) && spell.correct(w.replace(/’/g, "'"))) return true;
    return false;
  };

  return {
    isWord,
    suggest(word) {
      let s = cache.get(word);
      if (!s) {
        s = rankSuggestions(word, spell.suggest(word), isWord);
        if (word.includes("’")) s = s.map((x) => x.replace(/'/g, "’"));
        cache.set(word, s);
      }
      return s;
    },
    add(word) {
      spell.add(word);
      cache.clear();
    },
    remove(word) {
      spell.remove(word);
      cache.clear();
    },
    findTypos(text) {
      const groups = new Map<string, Typo>();
      const known = new Map<string, boolean>();
      for (const w of findWords(text)) {
        let ok = known.get(w.word);
        if (ok === undefined) known.set(w.word, (ok = isWord(w.word)));
        if (ok) continue;
        const key = w.word.toLowerCase();
        let g = groups.get(key);
        if (!g) groups.set(key, (g = { key, word: w.word, occurrences: [] }));
        g.occurrences.push({ start: w.start, end: w.end });
      }
      return [...groups.values()];
    },
  };
}
