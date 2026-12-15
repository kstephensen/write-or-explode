import { describe, expect, it } from "vitest";
import { statusText } from "../src/writing/progress";
import { Session } from "../src/writing/session";
import { DEFAULT_SETTINGS } from "../src/setup/settings";

describe("statusText", () => {
  it("shows words and elapsed for a minutes goal", () => {
    let t = 0;
    const s = new Session({ ...DEFAULT_SETTINGS, goalType: "minutes", minutes: 15 }, () => t);
    s.input("one two three");
    t = 65_000;
    expect(statusText(s)).toBe("3 words · 1:05 of 15 min");
  });

  it("shows count toward a words goal", () => {
    const s = new Session({ ...DEFAULT_SETTINGS, goalType: "words", words: 500 }, () => 0);
    s.input("one");
    expect(statusText(s)).toBe("1 / 500 words · 0:00");
  });
});
