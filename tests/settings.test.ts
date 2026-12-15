import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, loadSettings, normalizeSettings, saveSettings } from "../src/setup/settings";

describe("normalizeSettings", () => {
  it("returns defaults for garbage", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings("nope")).toEqual(DEFAULT_SETTINGS);
  });

  it("clamps numeric ranges", () => {
    const s = normalizeSettings({ minutes: 0, words: 99999, graceSeconds: 1 });
    expect(s.minutes).toBe(1);
    expect(s.words).toBe(5000);
    expect(s.graceSeconds).toBe(3);
    expect(normalizeSettings({ minutes: 500, words: 10, graceSeconds: 60 })).toMatchObject({
      minutes: 180,
      words: 50,
      graceSeconds: 15,
    });
  });

  it("keeps valid values", () => {
    const input = { goalType: "words", minutes: 20, words: 750, graceSeconds: 8, hardcore: false, hideText: true, title: "T" };
    expect(normalizeSettings(input)).toEqual(input);
  });
});

describe("load/save", () => {
  it("round-trips through storage", () => {
    localStorage.clear();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    saveSettings({ ...DEFAULT_SETTINGS, words: 1000, goalType: "words" });
    expect(loadSettings()).toMatchObject({ words: 1000, goalType: "words" });
  });

  it("survives corrupt JSON", () => {
    localStorage.setItem("woe.settings", "{bad");
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });
});
