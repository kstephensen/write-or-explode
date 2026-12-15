/**
 * The typo review as plain data: one decision per misspelling, in order.
 * The text is rebuilt from the decisions, so going back is just dropping the
 * last one.
 */
import type { Typo } from "../spell/checker";
import { matchCase } from "../spell/rank";

export type Decision =
  | { kind: "fix"; replacement: string }
  | { kind: "keep" }
  | { kind: "add" }
  | { kind: "delete" };

export interface ReviewState {
  items: Typo[];
  decisions: Decision[];
}

export function startReview(items: Typo[]): ReviewState {
  return { items, decisions: [] };
}

export function currentIndex(s: ReviewState): number {
  return s.decisions.length;
}

export function currentItem(s: ReviewState): Typo | null {
  return s.items[s.decisions.length] ?? null;
}

export function isDone(s: ReviewState): boolean {
  return s.decisions.length >= s.items.length;
}

/** Record a decision for the current item and move on. */
export function decide(s: ReviewState, d: Decision): ReviewState {
  if (isDone(s)) return s;
  if (d.kind === "fix" && (d.replacement === "" || d.replacement === currentItem(s)!.word)) d = { kind: "keep" };
  return { ...s, decisions: [...s.decisions, d] };
}

/** Undo the previous decision. Returns the state and the decision that was undone. */
export function back(s: ReviewState): { state: ReviewState; undone: Decision | null } {
  if (s.decisions.length === 0) return { state: s, undone: null };
  return { state: { ...s, decisions: s.decisions.slice(0, -1) }, undone: s.decisions[s.decisions.length - 1] };
}

export interface Tally {
  fixed: number;
  deleted: number;
  kept: number;
  added: number;
}

export function tally(s: ReviewState): Tally {
  const t = { fixed: 0, deleted: 0, kept: 0, added: 0 };
  for (const d of s.decisions) {
    if (d.kind === "fix") t.fixed++;
    else if (d.kind === "delete") t.deleted++;
    else if (d.kind === "add") t.added++;
    else t.kept++;
  }
  return t;
}

/** "3 fixed · 1 deleted · 2 kept", leaving out zeros. */
export function describeTally(t: Tally): string {
  const parts: string[] = [];
  if (t.fixed) parts.push(`${t.fixed} fixed`);
  if (t.deleted) parts.push(`${t.deleted} deleted`);
  if (t.kept) parts.push(`${t.kept} kept`);
  if (t.added) parts.push(`${t.added} added to dictionary`);
  return parts.join(" · ");
}

const isSentenceStart = (text: string, i: number): boolean => {
  let j = i - 1;
  while (j >= 0 && text[j] === " ") j--;
  return j < 0 || text[j] === "\n" || /[.!?]/.test(text[j]);
};

/**
 * Apply the fixes to `text` (the text the items were found in). Each fix
 * applies to every occurrence of its misspelling, matching each one's case.
 */
export function applyDecisions(text: string, s: ReviewState): string {
  return applyWithMarks(text, s).text;
}

/** Like applyDecisions, also returning where each replacement landed in the new text. */
export function applyWithMarks(text: string, s: ReviewState): { text: string; marks: Array<{ start: number; end: number }> } {
  const edits: Array<{ start: number; end: number; replacement: string; mark: boolean }> = [];
  s.decisions.forEach((d, i) => {
    for (const o of s.items[i].occurrences) {
      if (d.kind === "fix") {
        edits.push({ ...o, replacement: matchCase(text.slice(o.start, o.end), d.replacement), mark: true });
      } else if (d.kind === "delete") {
        edits.push({ ...deletion(text, o.start, o.end), mark: false });
      }
    }
  });
  edits.sort((a, b) => b.start - a.start);
  // Two deletions next to each other ("teh teh") can share a space: drop overlaps.
  for (let i = 1; i < edits.length; i++) {
    if (edits[i].end > edits[i - 1].start) edits[i].end = edits[i - 1].start;
  }
  edits.reverse();
  let out = "";
  let cursor = 0;
  const marks: Array<{ start: number; end: number }> = [];
  for (const e of edits) {
    out += text.slice(cursor, e.start);
    if (e.mark) marks.push({ start: out.length, end: out.length + e.replacement.length });
    out += e.replacement;
    cursor = e.end;
  }
  out += text.slice(cursor);
  return { text: out, marks };
}

/**
 * Remove a word and one space beside it, so no double space is left
 * ("a teh b" -> "a b", "a teh, b" -> "a, b"). If the word started a sentence,
 * the next word takes its capital ("Teh cat sat" -> "Cat sat").
 */
function deletion(text: string, start: number, end: number): { start: number; end: number; replacement: string } {
  const before = text[start - 1];
  const after = text[end];
  let s = start;
  let e = end;
  if (after === " ") e++;
  else if (before === " ") s--;
  let replacement = "";
  const word = text.slice(start, end);
  if (e === end + 1 && isSentenceStart(text, start) && word[0] !== word[0].toLowerCase()) {
    const next = text[e];
    if (next && next !== next.toUpperCase()) {
      replacement = next.toUpperCase();
      e++;
    }
  }
  return { start: s, end: e, replacement };
}
