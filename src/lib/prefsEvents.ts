/**
 * Local edits to synced preferences, for account/prefsSync.ts to save. The modules that own
 * each setting call these after writing it, so they don't need to import the sync (or the account).
 */

export type WordOp = "add" | "remove";

const editedListeners = new Set<() => void>();
const wordListeners = new Set<(word: string, op: WordOp) => void>();

/** A setting, the export format or the Drive folder was written. It may not have changed. */
export function prefsEdited(): void {
  editedListeners.forEach((cb) => cb());
}

export function onPrefsEdited(cb: () => void): () => void {
  editedListeners.add(cb);
  return () => editedListeners.delete(cb);
}

/** A word was added to or removed from the personal dictionary. */
export function wordEdited(word: string, op: WordOp): void {
  wordListeners.forEach((cb) => cb(word, op));
}

export function onWordEdited(cb: (word: string, op: WordOp) => void): () => void {
  wordListeners.add(cb);
  return () => wordListeners.delete(cb);
}
