/**
 * Settings sync: a signed-in person's settings (goal, grace, modes, export format, Drive folder)
 * and personal dictionary follow them across devices.
 *
 * The rule is simple: each change is saved to the account as soon as it's made, so the account
 * always holds the latest settings. On sign-in, page load, and coming back to the tab, the
 * account's copy is applied here. The prompt (title) is never synced.
 *
 * A save that fails (offline, server error) is kept in woe.prefsSync and sent before the next
 * pull, so it isn't overwritten by an older copy. Signed out, nothing is sent: the next sign-in
 * takes the account's settings, or saves this device's if the account has none yet.
 */
import { API_PATHS, type PrefsResponse } from "../../shared/api";
import { validatePrefs, validateWord, type PrefsPut, type PrefsWire } from "../../shared/prefs";
import { currentUser, onAccountChange, type AccountUser } from "./account";
import { clearChosenFolder, loadChosenFolder, saveChosenFolder } from "../drive/api";
import { createApi, type ApiResult } from "../lib/api";
import { KEYS } from "../lib/keys";
import { onPrefsEdited, onWordEdited, type WordOp } from "../lib/prefsEvents";
import { readJSON, writeJSON } from "../lib/storage";
import { loadSettings, normalizeSettings, saveSettings } from "../setup/settings";
import { replacePersonalWords } from "../spell/dictionary";

interface SyncState {
  v: 1;
  /** The account the unsaved changes belong to. */
  tag?: string;
  /** The settings changed and the account doesn't have them yet. */
  unsaved: boolean;
  /** Dictionary changes the account doesn't have yet; the last change to a word wins. */
  words: Record<string, WordOp>;
}

/** What changed when the account's copy was applied. */
export interface Applied {
  added: string[];
  removed: string[];
}

export interface PrefsSyncDeps {
  fetch?: typeof fetch;
  storage?: Storage;
  user?: () => AccountUser | null;
  /** Runs a sync later. Default: on the next task. */
  schedule?: (fn: () => void) => void;
}

class Stop extends Error {}

/** This device's synced settings. */
export function snapshot(storage?: Storage): PrefsWire {
  const s = loadSettings(storage);
  const folder = loadChosenFolder(storage);
  return {
    goalType: s.goalType,
    minutes: s.minutes,
    words: s.words,
    graceSeconds: s.graceSeconds,
    hardcore: s.hardcore,
    hideText: s.hideText,
    downloadFormat: readJSON<unknown>(KEYS.downloadFormat, "md", storage) === "txt" ? "txt" : "md",
    driveFolder: folder ? { id: folder.id, name: folder.name } : null,
  };
}

export function createPrefsSync(deps: PrefsSyncDeps = {}) {
  const client = createApi(deps.fetch);
  const storage = deps.storage;
  const getUser = deps.user ?? currentUser;
  const schedule = deps.schedule ?? ((fn: () => void) => void setTimeout(fn, 0));
  const appliedListeners = new Set<(a: Applied) => void>();

  /** The settings as last saved, applied or seen here: an edit that doesn't change them isn't saved. */
  let known = JSON.stringify(snapshot(storage));
  /** Writing the account's copy: those writes aren't edits. */
  let applying = false;
  let generation = 0;
  let running: Promise<void> | null = null;
  let again = false;

  function loadState(): SyncState {
    const s = readJSON<Partial<SyncState> | null>(KEYS.prefsSync, null, storage);
    if (!s || s.v !== 1 || typeof s.words !== "object" || s.words === null) return { v: 1, unsaved: false, words: {} };
    return { v: 1, tag: typeof s.tag === "string" ? s.tag : undefined, unsaved: s.unsaved === true, words: s.words };
  }

  /** The state for `tag`. Unsaved changes made under another account are dropped. */
  function stateFor(tag: string): SyncState {
    const s = loadState();
    return s.tag === tag ? s : { v: 1, tag, unsaved: false, words: {} };
  }

  async function api(method: "GET" | "PUT", body?: PrefsPut): Promise<PrefsResponse> {
    let res: ApiResult;
    try {
      res = await client.request(method, API_PATHS.prefs, { body });
    } catch {
      throw new Stop();
    }
    const b = res.body as { prefs?: unknown; words?: unknown } | undefined;
    if (res.status !== 200 || !b || !Array.isArray(b.words)) throw new Stop();
    return { prefs: b.prefs === null ? null : validatePrefs(b.prefs), words: b.words.filter(validateWord) };
  }

  /** Put the account's copy on this device. */
  function apply(reply: PrefsResponse, state: SyncState): void {
    if (reply.prefs && !state.unsaved) {
      const p = reply.prefs;
      applying = true;
      try {
        const { title } = loadSettings(storage);
        saveSettings(normalizeSettings({ ...p, title }), storage);
        writeJSON(KEYS.downloadFormat, p.downloadFormat, storage);
        if (p.driveFolder) saveChosenFolder(p.driveFolder, storage);
        else clearChosenFolder(storage);
      } finally {
        applying = false;
      }
      known = JSON.stringify(snapshot(storage));
    }
    // The account's words, with this device's unsaved changes on top.
    const words = new Set(reply.words);
    for (const [w, op] of Object.entries(state.words)) {
      if (op === "add") words.add(w);
      else words.delete(w);
    }
    const changed = replacePersonalWords([...words].sort(), storage);
    appliedListeners.forEach((cb) => cb(changed));
  }

  async function pass(tag: string, gen: number): Promise<void> {
    const live = () => {
      if (generation !== gen || getUser()?.tag !== tag) throw new Stop();
    };
    const state = stateFor(tag);
    const body: PrefsPut = {};
    const sentPrefs = state.unsaved ? snapshot(storage) : null;
    if (sentPrefs) body.prefs = sentPrefs;
    const sentWords = { ...state.words };
    const ops = Object.entries(sentWords);
    if (ops.length > 0) {
      body.words = { add: ops.filter(([, op]) => op === "add").map(([w]) => w), remove: ops.filter(([, op]) => op === "remove").map(([w]) => w) };
    }

    let reply = await api(body.prefs || body.words ? "PUT" : "GET", body.prefs || body.words ? body : undefined);
    live();
    if (!reply.prefs) {
      // The account has never saved settings: this device's become its own.
      reply = await api("PUT", { prefs: snapshot(storage) });
      live();
    }

    // Clear what was saved, on a fresh read: a change may have come in meanwhile.
    const now = stateFor(tag);
    if (sentPrefs && JSON.stringify(snapshot(storage)) === JSON.stringify(sentPrefs)) now.unsaved = false;
    for (const [w, op] of ops) if (now.words[w] === op) delete now.words[w];
    writeJSON(KEYS.prefsSync, now, storage);
    apply(reply, now);
  }

  async function run(): Promise<void> {
    do {
      again = false;
      const user = getUser();
      if (!user) return;
      try {
        await pass(user.tag, generation);
      } catch (e) {
        if (!(e instanceof Stop)) console.error("Settings sync failed:", e instanceof Error ? e.message : String(e));
      }
    } while (again);
  }

  /** Save anything unsaved and apply the account's copy (or once more after the sync in flight). Never throws. */
  function syncNow(): Promise<void> {
    if (running) {
      again = true;
      return running;
    }
    running = run().finally(() => {
      running = null;
    });
    return running;
  }

  function markUnsaved(update: (s: SyncState) => void): void {
    const user = getUser();
    if (!user) return;
    const s = stateFor(user.tag);
    update(s);
    writeJSON(KEYS.prefsSync, s, storage);
    schedule(() => void syncNow());
  }

  /** A setting may have changed: if it did, save it now. */
  function prefsChanged(): void {
    if (applying) return;
    const next = JSON.stringify(snapshot(storage));
    if (next === known) return;
    known = next;
    markUnsaved((s) => (s.unsaved = true));
  }

  /** A dictionary word was added or removed: save it now. */
  function wordChanged(word: string, op: WordOp): void {
    if (validateWord(word)) markUnsaved((s) => (s.words[word] = op));
  }

  /** The signed-in account changed (sign in, sign out, deleted, session ended). */
  function accountChanged(u: AccountUser | null): Promise<void> {
    generation++;
    return u ? syncNow() : Promise.resolve();
  }

  return {
    syncNow,
    prefsChanged,
    wordChanged,
    accountChanged,
    /** The account's copy was applied: re-read the settings and the dictionary. */
    onApplied: (cb: (a: Applied) => void) => appliedListeners.add(cb),
  };
}

export type PrefsSync = ReturnType<typeof createPrefsSync>;

/** Wire settings sync to the account and to local edits. `onApplied` refreshes the screens. */
export function initPrefsSync(opts: { onApplied: (a: Applied) => void }): PrefsSync {
  const s = createPrefsSync();
  s.onApplied(opts.onApplied);
  onPrefsEdited(() => s.prefsChanged());
  onWordEdited((w, op) => s.wordChanged(w, op));
  onAccountChange((u) => void s.accountChanged(u));
  const pull = () => {
    if (currentUser()) void s.syncNow();
  };
  window.addEventListener("online", pull);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") pull();
  });
  return s;
}
