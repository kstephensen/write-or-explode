/** Splitting a draft into words worth spellchecking. */

export interface WordSpan {
  start: number;
  end: number;
  word: string;
}

// Letters and digits, with inner apostrophes ("don't", "I’m"). Hyphens split words.
const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;
const URLISH = /^(?:[a-z][a-z0-9+.-]*:\/\/|www\.)|@|\.(?:com|org|net|io|dev|app|edu|gov)\b/i;

/**
 * Words to check, with their offsets. Skips URLs, emails, numbers and
 * acronyms, and single letters unless `singles` is set.
 */
export function findWords(text: string, { singles = false } = {}): WordSpan[] {
  const out: WordSpan[] = [];
  for (const chunk of text.matchAll(/\S+/g)) {
    if (URLISH.test(chunk[0])) continue;
    for (const m of chunk[0].matchAll(WORD)) {
      const word = m[0];
      if (/\p{N}/u.test(word)) continue;
      if (word.length < 2 && !singles) continue;
      if (word.length <= 5 && word === word.toUpperCase() && word !== word.toLowerCase()) continue;
      const start = chunk.index! + m.index!;
      out.push({ start, end: start + word.length, word });
    }
  }
  return out;
}

/**
 * Where the sentence holding [start, end) begins and ends: from just after the
 * previous full stop or line break to its own full stop (included).
 */
export function sentenceBounds(text: string, start: number, end: number): { start: number; end: number } {
  let s = start;
  while (s > 0 && text[s - 1] !== "\n" && !(/\s/.test(text[s - 1]) && /[.!?]/.test(text[s - 2] ?? ""))) s--;
  let e = end;
  while (e < text.length && text[e] !== "\n" && !/[.!?]/.test(text[e])) e++;
  if (e < text.length && text[e] !== "\n") e++; // keep the full stop
  return { start: s, end: e };
}

/**
 * The sentence around [start, end), trimmed to at most `max` characters
 * (with ellipses), for showing a typo in context.
 */
export function sentenceAround(
  text: string,
  start: number,
  end: number,
  max = 160,
): { before: string; word: string; after: string } {
  const { start: s, end: e } = sentenceBounds(text, start, end);
  let before = text.slice(s, start).trimStart();
  let after = text.slice(end, e).trimEnd();
  const room = Math.max(0, max - (end - start));
  if (before.length + after.length > room) {
    const half = Math.floor(room / 2);
    const keepBefore = Math.min(before.length, Math.max(half, room - after.length));
    const keepAfter = Math.min(after.length, room - keepBefore);
    if (keepBefore < before.length) before = "…" + before.slice(before.length - keepBefore).replace(/^\S*\s/, "");
    if (keepAfter < after.length) after = after.slice(0, keepAfter).replace(/\s\S*$/, "") + "…";
  }
  return { before, word: text.slice(start, end), after };
}
