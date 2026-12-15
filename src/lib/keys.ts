/**
 * Every key this app stores in the browser, in one place, so names can't collide and a
 * migration can't miss one.
 *
 * These names are what's on people's devices: renaming one loses whatever was saved under it,
 * unless migrateLegacyKeys() moves it. The tests spell the names out on purpose, so a rename
 * breaks them.
 */

/** localStorage: kept across visits. */
export const KEYS = {
  /** Goal type and amounts, grace period, hardcore, hide text, title (setup/settings.ts). */
  settings: "woe.settings",
  /** Every finished or lost run, for the streak and weekly words (stats/stats.ts). */
  history: "woe.history",
  /** The finished draft until it's copied, downloaded or saved: the safety net (done/draft.ts). */
  completedDraft: "woe.completedDraft",
  /** Words added to the spellchecker (spell/dictionary.ts). */
  dictionary: "woe.dictionary",
  /** Per-account sync bookkeeping: last pull time and account epoch (account/sync.ts). */
  sync: "woe.sync",
  /** Download as .md or .txt (done/screen.ts). */
  downloadFormat: "woe.downloadFormat",
  /** The Drive folder picked for saves (drive/api.ts). */
  driveFolder: "woe.driveFolder",
  /** The app's own Drive folder, once made (drive/api.ts). */
  driveAppFolder: "woe.driveAppFolder",
} as const;

/** sessionStorage: this tab only. */
export const SESSION_KEYS = {
  /** The Drive command to finish after coming back from connecting Drive (done/drive.ts). */
  driveResume: "woe.driveResume",
} as const;

/**
 * Data saved under the app's old name ("Forward"), and where it moves. `driveFolderId` goes to
 * a key nothing reads any more (Drive folders are now saved as { id, name } in
 * KEYS.driveFolder); it's kept so old data is still cleaned up the same way.
 */
const LEGACY: ReadonlyArray<[from: string, to: string]> = [
  ["forward.settings", KEYS.settings],
  ["forward.completedDraft", KEYS.completedDraft],
  ["forward.driveFolderId", "woe.driveFolderId"],
  ["forward.history", KEYS.history],
];

/**
 * One-time move of data saved under the app's old name ("Forward") to the
 * current keys, so existing settings, drafts and history carry over.
 */
export function migrateLegacyKeys(storage: Storage = localStorage): void {
  try {
    for (const [from, to] of LEGACY) {
      const old = storage.getItem(from);
      if (old !== null && storage.getItem(to) === null) storage.setItem(to, old);
      storage.removeItem(from);
    }
  } catch {
    /* storage unavailable */
  }
}
