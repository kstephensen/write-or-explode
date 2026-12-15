/**
 * The completed draft, kept in localStorage as a safety net until it's copied, downloaded or
 * saved to Drive.
 */
import { KEYS } from "../lib/keys";
import { readJSON, remove, writeJSON } from "../lib/storage";
import { wordCount } from "../lib/text";

export interface CompletedDraft {
  text: string;
  title: string;
  /** ISO timestamp */
  completedAt: string;
  elapsedMs: number;
  /** Words at the moment the challenge ended. Edits on the Done screen don't change it. */
  words: number;
}

/**
 * Only completed drafts are ever stored. A draft in progress lives in memory
 * only: losing it is the point.
 */
export function saveCompletedDraft(d: CompletedDraft, storage?: Storage): boolean {
  return writeJSON(KEYS.completedDraft, d, storage);
}

export function loadCompletedDraft(storage?: Storage): CompletedDraft | null {
  const d = readJSON<Partial<CompletedDraft> | null>(KEYS.completedDraft, null, storage);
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
  remove(KEYS.completedDraft, storage);
}
