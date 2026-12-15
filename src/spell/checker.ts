import nspell from "nspell";
import { findWords } from "./tokens";
import { isCommon } from "./common";
import { confidentFix, rankSuggestions, typoDistance } from "./rank";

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
  /** Set for a misplaced space across two words ("kindo f" -> "kind of"). */
  suggestions?: string[];
}

export interface Checker {
  isWord(word: string): boolean;
  /** Ranked suggestions (memoised). */
  suggest(word: string): string[];
  add(word: string): void;
  remove(word: string): void;
  /** The fix to apply without asking, or null when it should be reviewed. */
  autoFix(typo: Typo): string | null;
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

  /**
   * A real word on its own. Of single letters, "a" and "I" are words and
   * capitals are labels ("plan B"); other lowercase letters are strays.
   */
  const valid = (w: string): boolean =>
    w.length > 1 ? isWord(w) : /^[aI]$/i.test(w) || w !== w.toLowerCase();

  /** Ways to fix two words by moving the space between them (by up to 2 letters) or removing it. */
  const spaceFixes = (a: string, b: string): string[] => {
    const joined = a + b;
    const out: string[] = [];
    if (valid(joined)) out.push(joined);
    for (let k = Math.max(1, a.length - 2); k <= Math.min(joined.length - 1, a.length + 2); k++) {
      if (k === a.length) continue;
      const x = joined.slice(0, k);
      const y = joined.slice(k);
      if (valid(x) && valid(y)) out.push(`${x} ${y}`);
    }
    const phrase = `${a} ${b}`.toLowerCase();
    return out
      .map((c) => ({ c, d: typoDistance(phrase, c.toLowerCase()) }))
      .sort((p, q) => p.d - q.d)
      .slice(0, 3)
      .map((p) => p.c);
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
    autoFix(typo) {
      return confidentFix(typo.word, typo.suggestions ?? this.suggest(typo.word));
    },
    findTypos(text) {
      const groups = new Map<string, Typo>();
      const known = new Map<string, boolean>();
      const ok = (w: string): boolean => {
        let v = known.get(w);
        if (v === undefined) known.set(w, (v = valid(w)));
        return v;
      };
      const add = (key: string, word: string, o: Occurrence, suggestions?: string[]) => {
        let g = groups.get(key);
        if (!g) groups.set(key, (g = { key, word, occurrences: [], ...(suggestions ? { suggestions } : {}) }));
        g.occurrences.push(o);
      };
      const words = findWords(text, { singles: true });
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        const n = words[i + 1];
        // A space in the wrong place: "kindo f", "kin dof", "th e".
        if (n && text.slice(w.end, n.start) === " " && (!ok(w.word) || !ok(n.word))) {
          const fixes = spaceFixes(w.word, n.word);
          if (fixes.length) {
            const phrase = `${w.word} ${n.word}`;
            // Moving a space is one slip. Rare words make a fix less likely.
            const rarity = (fix: string) => fix.split(" ").filter((x) => !isCommon(x)).length * 0.3;
            const pairCost = 0.35 + rarity(fixes[0]);
            const singleCost = Math.min(
              ...[w.word, n.word].filter((x) => x.length > 1 && !ok(x)).map((x) => {
                const best = this.suggest(x)[0];
                return best ? typoDistance(x.toLowerCase(), best.toLowerCase()) + rarity(best) : Infinity;
              }),
            );
            // A stray lowercase letter ("kindo f") or two misspellings in a row
            // almost always mean the space slipped; otherwise pick the cheaper fix.
            const strayLetter = (x: string) => x.length === 1 && !ok(x);
            const strong = strayLetter(w.word) || strayLetter(n.word) || (!ok(w.word) && !ok(n.word));
            if (strong || pairCost < singleCost) {
              add(phrase.toLowerCase(), phrase, { start: w.start, end: n.end }, fixes);
              i++;
              continue;
            }
          }
        }
        if (w.word.length < 2 || ok(w.word)) continue; // stray single letters aren't flagged alone
        add(w.word.toLowerCase(), w.word, { start: w.start, end: w.end });
      }
      return [...groups.values()];
    },
  };
}
