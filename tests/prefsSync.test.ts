import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrefsWire } from "../shared/prefs";
import type { AccountUser } from "../src/account/account";
import { createPrefsSync, snapshot } from "../src/account/prefsSync";
import { loadChosenFolder, saveChosenFolder } from "../src/drive/api";
import { onPrefsEdited, onWordEdited } from "../src/lib/prefsEvents";
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from "../src/setup/settings";
import { addPersonalWord, loadPersonalWords, removePersonalWord } from "../src/spell/dictionary";

const ADA: AccountUser = { name: "Ada", email: "ada@example.com", picture: null, tag: "aaaaaaaaaaaaaaaa", drive: false };
const BOB: AccountUser = { name: "Bob", email: "bob@example.com", picture: null, tag: "bbbbbbbbbbbbbbbb", drive: false };

const SERVER_PREFS: PrefsWire = {
  goalType: "words",
  minutes: 20,
  words: 750,
  graceSeconds: 8,
  hardcore: false,
  hideText: true,
  downloadFormat: "txt",
  driveFolder: { id: "folder1", name: "Drafts" },
};

type Body = { prefs?: PrefsWire; words?: { add: string[]; remove: string[] } };

/** A fake /api/prefs with the server's behaviour, and a switch to take it offline. */
function fakeServer() {
  const state = { prefs: null as PrefsWire | null, words: new Set<string>(), offline: false };
  const calls: { method: string; body?: Body }[] = [];
  const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (state.offline) throw new TypeError("offline");
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Body) : undefined;
    calls.push({ method, body });
    if (method === "PUT") {
      if (body?.prefs) state.prefs = body.prefs;
      body?.words?.remove.forEach((w) => state.words.delete(w));
      body?.words?.add.forEach((w) => state.words.add(w));
    }
    return new Response(JSON.stringify({ prefs: state.prefs, words: [...state.words].sort() }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  return { state, calls, fetch: fetch as unknown as typeof globalThis.fetch, puts: () => calls.filter((c) => c.method === "PUT") };
}

const unsubscribe: (() => void)[] = [];

function setup(user: AccountUser | null = ADA) {
  const server = fakeServer();
  let who = user;
  const scheduled: (() => void)[] = [];
  const sync = createPrefsSync({ fetch: server.fetch, user: () => who, schedule: (fn) => scheduled.push(fn) });
  // Wired as in initPrefsSync.
  unsubscribe.push(onPrefsEdited(() => sync.prefsChanged()), onWordEdited((w, op) => sync.wordChanged(w, op)));
  const applied = vi.fn();
  sync.onApplied(applied);
  /** Run the syncs that local changes scheduled. */
  const flush = async () => {
    while (scheduled.length) await (scheduled.shift()!(), sync.syncNow());
  };
  return {
    server,
    sync,
    applied,
    flush,
    signIn: async (u: AccountUser | null) => {
      who = u;
      await sync.accountChanged(u);
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  unsubscribe.splice(0).forEach((u) => u());
});

describe("settings sync", () => {
  it("on sign-in, takes the account's settings but keeps this device's prompt", async () => {
    saveSettings({ ...DEFAULT_SETTINGS, title: "My prompt" });
    const t = setup();
    t.server.state.prefs = SERVER_PREFS;
    await t.signIn(ADA);

    expect(t.server.puts()).toHaveLength(0);
    expect(loadSettings()).toEqual({ goalType: "words", minutes: 20, words: 750, graceSeconds: 8, hardcore: false, hideText: true, title: "My prompt" });
    expect(localStorage.getItem("woe.downloadFormat")).toBe('"txt"');
    expect(loadChosenFolder()).toEqual({ id: "folder1", name: "Drafts" });
    expect(t.applied).toHaveBeenCalledTimes(1);
    // Applying isn't an edit: nothing is sent back.
    await t.flush();
    expect(t.server.puts()).toHaveLength(0);
  });

  it("saves this device's settings when the account has none yet", async () => {
    saveSettings({ ...DEFAULT_SETTINGS, minutes: 45, title: "secret" });
    const t = setup();
    await t.signIn(ADA);
    expect(t.server.puts()).toHaveLength(1);
    expect(t.server.state.prefs).toMatchObject({ minutes: 45 });
    expect(t.server.state.prefs).not.toHaveProperty("title");
  });

  it("saves each change as it's made, and never sends the prompt", async () => {
    const t = setup();
    t.server.state.prefs = SERVER_PREFS;
    await t.signIn(ADA);

    saveSettings({ ...loadSettings(), graceSeconds: 12 });
    await t.flush();
    expect(t.server.puts().at(-1)!.body!.prefs).toMatchObject({ graceSeconds: 12 });

    saveChosenFolder({ id: "folder2", name: "Other" });
    await t.flush();
    expect(t.server.state.prefs!.driveFolder).toEqual({ id: "folder2", name: "Other" });

    // Only the prompt changed: nothing to save.
    const before = t.server.puts().length;
    saveSettings({ ...loadSettings(), title: "A new prompt" });
    await t.flush();
    expect(t.server.puts()).toHaveLength(before);
  });

  it("doesn't send anything while signed out", async () => {
    const t = setup(null);
    saveSettings({ ...DEFAULT_SETTINGS, minutes: 7 });
    addPersonalWord("Zanzibar");
    await t.flush();
    expect(t.server.calls).toHaveLength(0);
  });

  it("keeps a change made offline, and saves it before taking the account's copy", async () => {
    const t = setup();
    t.server.state.prefs = SERVER_PREFS;
    await t.signIn(ADA);

    t.server.state.offline = true;
    saveSettings({ ...loadSettings(), minutes: 99 });
    await t.flush();
    expect(t.server.state.prefs.minutes).toBe(20);

    t.server.state.offline = false;
    await t.sync.syncNow(); // e.g. back online, or the next page load
    expect(t.server.state.prefs.minutes).toBe(99);
    expect(loadSettings().minutes).toBe(99);
  });

  it("drops another account's unsaved changes instead of sending them", async () => {
    const t = setup();
    t.server.state.prefs = SERVER_PREFS;
    await t.signIn(ADA);
    t.server.state.offline = true;
    saveSettings({ ...loadSettings(), minutes: 99 });
    addPersonalWord("Ada");
    await t.flush();

    t.server.state.offline = false;
    t.server.state.prefs = { ...SERVER_PREFS, minutes: 5 };
    await t.signIn(BOB); // the fake server stands in for Bob's account now
    expect(t.server.puts()).toHaveLength(0);
    expect(loadSettings().minutes).toBe(5);
    expect(loadPersonalWords()).toEqual([]);
  });

  it("snapshot holds only the synced settings", () => {
    saveSettings({ ...DEFAULT_SETTINGS, title: "secret" });
    expect(Object.keys(snapshot()).sort()).toEqual(["downloadFormat", "driveFolder", "goalType", "graceSeconds", "hardcore", "hideText", "minutes", "words"]);
  });
});

describe("dictionary sync", () => {
  it("saves each added or removed word, and takes the account's words", async () => {
    const t = setup();
    t.server.state.prefs = SERVER_PREFS;
    t.server.state.words.add("Lovelace");
    await t.signIn(ADA);
    expect(loadPersonalWords()).toEqual(["Lovelace"]);
    expect(t.applied).toHaveBeenLastCalledWith({ added: ["Lovelace"], removed: [] });

    addPersonalWord("Zanzibar");
    await t.flush();
    expect(t.server.puts().at(-1)!.body).toEqual({ words: { add: ["Zanzibar"], remove: [] } });

    removePersonalWord("Lovelace");
    await t.flush();
    expect([...t.server.state.words]).toEqual(["Zanzibar"]);
    expect(loadPersonalWords()).toEqual(["Zanzibar"]);
  });

  it("keeps a word added offline when the account's copy arrives", async () => {
    const t = setup();
    t.server.state.prefs = SERVER_PREFS;
    await t.signIn(ADA);
    t.server.state.offline = true;
    addPersonalWord("Zanzibar");
    await t.flush();
    expect(loadPersonalWords()).toEqual(["Zanzibar"]);

    t.server.state.offline = false;
    await t.sync.syncNow();
    expect([...t.server.state.words]).toEqual(["Zanzibar"]);
    expect(loadPersonalWords()).toEqual(["Zanzibar"]);
  });
});
