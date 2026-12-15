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
  | { kind: "add" };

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

export function tally(s: ReviewState): { fixed: number; kept: number; added: number } {
  const t = { fixed: 0, kept: 0, added: 0 };
  for (const d of s.decisions) {
    if (d.kind === "fix") t.fixed++;
    else if (d.kind === "add") t.added++;
    else t.kept++;
  }
  return t;
}

/**
 * Apply the fixes to `text` (the text the items were found in). Each fix
 * applies to every occurrence of its misspelling, matching each one's case.
 */
export function applyDecisions(text: string, s: ReviewState): string {
  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  s.decisions.forEach((d, i) => {
    if (d.kind !== "fix") return;
    for (const o of s.items[i].occurrences) {
      edits.push({ ...o, replacement: matchCase(text.slice(o.start, o.end), d.replacement) });
    }
  });
  edits.sort((a, b) => b.start - a.start);
  let out = text;
  for (const e of edits) out = out.slice(0, e.start) + e.replacement + out.slice(e.end);
  return out;
}
