/**
 * Suggestion ranking tuned for the typos you make when you can't backspace:
 * swapped letters, a dropped or doubled letter, a neighbouring key, two
 * words run together.
 */

import { isCommon } from "./common";

const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
const POS = new Map<string, [number, number]>();
ROWS.forEach((row, r) => [...row].forEach((ch, c) => POS.set(ch, [r, c + r * 0.5])));

/** True when two letters are next to each other on a QWERTY keyboard. */
export function adjacentKeys(a: string, b: string): boolean {
  const pa = POS.get(a.toLowerCase());
  const pb = POS.get(b.toLowerCase());
  if (!pa || !pb || a.toLowerCase() === b.toLowerCase()) return false;
  return Math.abs(pa[0] - pb[0]) <= 1 && Math.abs(pa[1] - pb[1]) <= 1;
}

const COST = {
  transpose: 0.5,
  adjacentSub: 0.6,
  sub: 1.2,
  doubled: 0.4, // insert or delete a repeated letter
  apostrophe: 0.3,
  space: 0.3,
  indel: 1,
  dropped: 0.7, // the writer skipped a letter of the intended word
  caseOnly: 0.1,
};

const isApostrophe = (c: string) => c === "'" || c === "’";

function indelCost(s: string, i: number): number {
  const c = s[i];
  if (isApostrophe(c)) return COST.apostrophe;
  if (c === " ") return COST.space;
  if (s[i - 1] === c || s[i + 1] === c) return COST.doubled;
  return COST.indel;
}

function droppedCost(s: string, i: number): number {
  const c = indelCost(s, i);
  return c === COST.indel ? COST.dropped : c;
}

function subCost(a: string, b: string): number {
  if (a === b) return 0;
  if (a.toLowerCase() === b.toLowerCase()) return COST.caseOnly;
  if (isApostrophe(a) && isApostrophe(b)) return 0;
  return adjacentKeys(a, b) ? COST.adjacentSub : COST.sub;
}

/** Weighted edit distance (with adjacent transpositions) from what was typed to a candidate. */
export function typoDistance(typed: string, candidate: string): number {
  const a = typed;
  const b = candidate;
  const d: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) d[i][0] = d[i - 1][0] + indelCost(a, i - 1);
  for (let j = 1; j <= b.length; j++) d[0][j] = d[0][j - 1] + indelCost(b, j - 1);
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(
        d[i - 1][j] + indelCost(a, i - 1), // typed an extra character
        d[i][j - 1] + droppedCost(b, j - 1), // dropped a character
        d[i - 1][j - 1] + subCost(a[i - 1], b[j - 1]),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] && a[i - 1] !== a[i - 2]) {
        v = Math.min(v, d[i - 2][j - 2] + COST.transpose);
      }
      d[i][j] = v;
    }
  }
  return d[a.length][b.length];
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz'";

/** Every string one edit away (delete, swap, replace, insert), lowercase. */
export function edits1(word: string): Set<string> {
  const w = word.toLowerCase();
  const out = new Set<string>();
  for (let i = 0; i <= w.length; i++) {
    const L = w.slice(0, i);
    const R = w.slice(i);
    if (R) out.add(L + R.slice(1));
    if (R.length > 1) out.add(L + R[1] + R[0] + R.slice(2));
    for (const c of ALPHABET) {
      if (R) out.add(L + c + R.slice(1));
      out.add(L + c + R);
    }
  }
  out.delete(w);
  return out;
}

/** "andthe" -> "and the" when both halves are words. */
export function splitCandidates(word: string, isWord: (w: string) => boolean): string[] {
  const out: string[] = [];
  for (let i = 1; i < word.length; i++) {
    const a = word.slice(0, i);
    const b = word.slice(i);
    // Short fragments like "ta" or "cu" are technically words; only allow common ones.
    const ok = (s: string) => (s.length > 1 || /^[aI]$/i.test(s)) && isWord(s) && (isCommon(s) || s.length >= 4);
    if (ok(a) && ok(b)) out.push(`${a} ${b}`);
  }
  return out;
}

/**
 * How unlikely `suggestion` is as the intended word for `typed`: the typo
 * distance, plus small penalties for a change of case and for rare words.
 */
export function suggestionScore(typed: string, suggestion: string): number {
  const rare = suggestion.split(" ").filter((w) => !isCommon(w)).length * 0.15;
  return typoDistance(typed.toLowerCase(), suggestion.toLowerCase()) + caseCost(typed, suggestion) + rare;
}

/**
 * Combine the dictionary's suggestions with one-edit candidates and splits,
 * rank them by how likely each is as a typo of `word`, and keep the best `n`.
 */
export function rankSuggestions(
  word: string,
  dictionarySuggestions: string[],
  isWord: (w: string) => boolean,
  n = 3,
): string[] {
  const order = new Map<string, number>();
  const push = (s: string) => {
    if (s && s !== word && !order.has(s)) order.set(s, order.size);
  };
  // Lowercase one-edit words; dictionary suggestions keep their own case ("Paris").
  for (const c of edits1(word)) if (isWord(c)) push(c);
  dictionarySuggestions.forEach(push);
  splitCandidates(word, isWord).forEach(push);
  const ranked = [...order.keys()]
    .map((s) => ({ s, cost: suggestionScore(word, s), i: order.get(s)! }))
    .sort((x, y) => x.cost - y.cost || x.i - y.i);
  // "the" and "The" are one choice (case is matched when applied): keep the best-scored.
  const seen = new Set<string>();
  return ranked
    .filter((x) => !seen.has(x.s.toLowerCase()) && seen.add(x.s.toLowerCase()))
    .slice(0, n)
    .map((x) => x.s);
}

/**
 * The fix to apply without asking, or null. Only when the best suggestion
 * is a single typing slip away and clearly ahead of the runner-up, so names
 * and unusual words are left for the review.
 */
export function confidentFix(typed: string, suggestions: string[]): string | null {
  const [best, next] = suggestions.map((s) => suggestionScore(typed, s));
  if (best === undefined || best > 0.7) return null;
  if (next !== undefined && next - best < 0.25) return null;
  return suggestions[0];
}

/** Give `replacement` the capitalisation of `original` (Teh -> The, TEH -> THE). */
export function matchCase(original: string, replacement: string): string {
  const letters = original.replace(/[^\p{L}]/gu, "");
  if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) {
    return replacement.toUpperCase();
  }
  const first = original[0];
  if (first && first === first.toUpperCase() && first !== first.toLowerCase()) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

/** Small penalty for suggestions written in a different case (an acronym or name for a plain word). */
function caseCost(typed: string, suggestion: string): number {
  if (suggestion === suggestion.toLowerCase()) return 0;
  const typedLower = typed === typed.toLowerCase();
  return suggestion === suggestion.toUpperCase() ? 0.4 : typedLower ? 0.15 : 0.05;
}
