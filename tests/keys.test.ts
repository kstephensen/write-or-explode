import { describe, expect, it } from "vitest";
import { KEYS, migrateLegacyKeys, SESSION_KEYS } from "../src/lib/keys";

describe("storage keys", () => {
  const local = Object.values(KEYS);
  const session = Object.values(SESSION_KEYS);

  it("are all different, across localStorage and sessionStorage", () => {
    const all = [...local, ...session];
    expect(new Set(all).size).toBe(all.length);
  });

  it("all start with woe.", () => {
    for (const key of [...local, ...session]) expect(key).toMatch(/^woe\.[A-Za-z]+$/);
  });
});

describe("migrateLegacyKeys", () => {
  it("moves data saved under the old app name", () => {
    localStorage.clear();
    localStorage.setItem("forward.settings", '{"words":900}');
    localStorage.setItem("forward.history", "[]");
    localStorage.setItem("woe.history", '[{"kept":1}]');
    migrateLegacyKeys();
    expect(localStorage.getItem("woe.settings")).toBe('{"words":900}');
    expect(localStorage.getItem("woe.history")).toBe('[{"kept":1}]');
    expect(localStorage.getItem("forward.settings")).toBeNull();
    expect(localStorage.getItem("forward.history")).toBeNull();
  });
});
