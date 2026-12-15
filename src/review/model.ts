/**
 * The typo review as plain data: a list of steps, in order. A step is either a
 * decision about one misspelling, or a hand edit of a stretch of the text
 * (usually the sentence shown). The text is rebuilt from the steps, so going
 * back is just dropping the last one.
 *
 * A hand edit covers every misspelling inside it: those spots are settled and
 * the review skips any item that has nothing left outside hand edits.
 */
import type { Typo } from "../spell/checker";
import { matchCase } from "../spell/rank";

export type Decision =
  | { kind: "fix"; replacement: string }
  | { kind: "keep" }
  | { kind: "add" }
  | { kind: "delete" };

/** A hand edit: replace [start, end) of the original text with `text`. */
export interface Rewrite {
  start: number;
  end: number;
  text: string;
}

export type Step = { item: number; decision: Decision } | { rewrite: Rewrite };

export interface ReviewState {
  items: Typo[];
  steps: Step[];
}

type Span = { start: number; end: number };
const overlaps = (a: Span, b: Span): boolean => a.start < b.end && a.end > b.start;

export function startReview(items: Typo[]): ReviewState {
  return { items, steps: [] };
}

function rewrites(s: ReviewState): Rewrite[] {
  return s.steps.flatMap((st) => ("rewrite" in st ? [st.rewrite] : []));
}

/** The occurrences of item `i` that no hand edit has covered. */
export function liveOccurrences(s: ReviewState, i: number): Typo["occurrences"] {
  const rs = rewrites(s);
  return s.items[i].occurrences.filter((o) => !rs.some((r) => overlaps(o, r)));
}

/** The item being asked about: the first undecided one with something left to fix. */
export function currentIndex(s: ReviewState): number {
  let last = -1;
  for (const st of s.steps) if ("item" in st) last = st.item;
  let i = last + 1;
  while (i < s.items.length && liveOccurrences(s, i).length === 0) i++;
  return i;
}

/** The current item, with only its live occurrences. */
export function currentItem(s: ReviewState): Typo | null {
  const i = currentIndex(s);
  const item = s.items[i];
  return item ? { ...item, occurrences: liveOccurrences(s, i) } : null;
}

export function isDone(s: ReviewState): boolean {
  return currentIndex(s) >= s.items.length;
}

/** Record a decision for the current item and move on. */
export function decide(s: ReviewState, d: Decision): ReviewState {
  if (isDone(s)) return s;
  const item = currentIndex(s);
  if (d.kind === "fix" && (d.replacement === "" || d.replacement === s.items[item].word)) d = { kind: "keep" };
  return { ...s, steps: [...s.steps, { item, decision: d }] };
}

/**
 * The stretch [start, end) of `text` as it reads now, ready to edit by hand.
 * Widened to take in any earlier edit that overlaps it, so the hand edit can
 * replace those edits whole.
 */
export function editableSpan(text: string, s: ReviewState, start: number, end: number): Rewrite {
  const edits = collectEdits(text, s);
  let span = { start, end };
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of edits) {
      if (overlaps(e, span)) {
        const next = { start: Math.min(span.start, e.start), end: Math.max(span.end, e.end) };
        if (next.start !== span.start || next.end !== span.end) {
          span = next;
          grew = true;
        }
      }
    }
  }
  const inside = edits.filter((e) => e.start >= span.start && e.end <= span.end);
  return { ...span, text: build(text, inside, span.start, span.end).text };
}

/** Replace a span (from editableSpan) with the user's own text. Unchanged text changes nothing. */
export function rewrite(s: ReviewState, span: Rewrite, text: string): ReviewState {
  if (text === span.text) return s;
  return { ...s, steps: [...s.steps, { rewrite: { start: span.start, end: span.end, text } }] };
}

/** Undo the previous step. Returns the state and the step that was undone. */
export function back(s: ReviewState): { state: ReviewState; undone: Step | null } {
  if (s.steps.length === 0) return { state: s, undone: null };
  return { state: { ...s, steps: s.steps.slice(0, -1) }, undone: s.steps[s.steps.length - 1] };
}

export interface Tally {
  fixed: number;
  deleted: number;
  kept: number;
  added: number;
  edited: number;
}

export function tally(s: ReviewState): Tally {
  const t = { fixed: 0, deleted: 0, kept: 0, added: 0, edited: 0 };
  for (const st of s.steps) {
    if ("rewrite" in st) t.edited++;
    else if (st.decision.kind === "fix") t.fixed++;
    else if (st.decision.kind === "delete") t.deleted++;
    else if (st.decision.kind === "add") t.added++;
    else t.kept++;
  }
  return t;
}

/** "3 fixed · 1 deleted · 2 kept", leaving out zeros. */
export function describeTally(t: Tally): string {
  const parts: string[] = [];
  if (t.fixed) parts.push(`${t.fixed} fixed`);
  if (t.edited) parts.push(`${t.edited} edited by hand`);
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
 * Apply the steps to `text` (the text the items were found in). Each fix
 * applies to every live occurrence of its misspelling, matching each one's case.
 */
export function applyDecisions(text: string, s: ReviewState): string {
  return applyWithMarks(text, s).text;
}

type Edit = { start: number; end: number; replacement: string; mark: boolean };

/** The edits the steps make to `text`, in original offsets, sorted and not overlapping. */
function collectEdits(text: string, s: ReviewState): Edit[] {
  const rs = rewrites(s);
  let edits: Edit[] = [];
  for (const st of s.steps) {
    if ("rewrite" in st) {
      const r = st.rewrite;
      // The hand edit already holds whatever the earlier edits did inside it.
      edits = edits.filter((e) => !(e.start >= r.start && e.end <= r.end));
      edits.push({ start: r.start, end: r.end, replacement: r.text, mark: false });
      continue;
    }
    const d = st.decision;
    if (d.kind !== "fix" && d.kind !== "delete") continue;
    for (const o of s.items[st.item].occurrences) {
      if (rs.some((r) => overlaps(o, r))) continue;
      if (d.kind === "fix") {
        edits.push({ ...o, replacement: matchCase(text.slice(o.start, o.end), d.replacement), mark: true });
      } else {
        edits.push({ ...deletion(text, o.start, o.end), mark: false });
      }
    }
  }
  edits.sort((a, b) => b.start - a.start || b.end - a.end);
  // Two deletions next to each other ("teh teh") can share a space: drop overlaps.
  for (let i = 1; i < edits.length; i++) {
    if (edits[i].end > edits[i - 1].start) edits[i].end = Math.max(edits[i].start, edits[i - 1].start);
  }
  return edits.reverse();
}

/** Rebuild text[from, to) with `edits` (sorted, inside the range) applied. */
function build(text: string, edits: Edit[], from: number, to: number): { text: string; marks: Span[] } {
  let out = "";
  let cursor = from;
  const marks: Span[] = [];
  for (const e of edits) {
    out += text.slice(cursor, e.start);
    if (e.mark) marks.push({ start: out.length, end: out.length + e.replacement.length });
    out += e.replacement;
    cursor = e.end;
  }
  out += text.slice(cursor, to);
  return { text: out, marks };
}

/** Like applyDecisions, also returning where each replacement landed in the new text. */
export function applyWithMarks(text: string, s: ReviewState): { text: string; marks: Span[] } {
  return build(text, collectEdits(text, s), 0, text.length);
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
