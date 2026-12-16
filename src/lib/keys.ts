/**
 * Every key this app stores in the browser, in one place, so names can't collide and a
 * migration can't miss one.
 *
 * These names are what's on people's devices: renaming one loses whatever was saved under it.
 * The tests spell the names out on purpose, so a rename breaks them.
 */

/** localStorage: kept across visits. */
export const KEYS = {
  /** Goal type and amounts, grace period, hardcore, hide text, title (setup/settings.ts). */
  settings: "woe.settings",
  /** Every finished or lost run, for the streak and weekly words (stats/stats.ts). */
  history: "woe.history",
  /** The finished draft until it's copied, exported or saved: the safety net (done/draft.ts). */
  completedDraft: "woe.completedDraft",
  /** Words added to the spellchecker (spell/dictionary.ts). */
  dictionary: "woe.dictionary",
  /** Per-account sync bookkeeping: last pull time and account epoch (account/sync.ts). */
  sync: "woe.sync",
  /** Settings and dictionary changes that failed to save to the account, to retry (account/prefsSync.ts). */
  prefsSync: "woe.prefsSync",
  /** Export as .md or .txt (done/screen.ts). */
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
