import { describe, expect, it } from "vitest";
import { Session } from "../src/writing/session";
import { DEFAULT_SETTINGS } from "../src/setup/settings";

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("Session", () => {
  it("starts the clock on first input, not on creation", () => {
    const c = clock();
    const s = new Session(DEFAULT_SETTINGS, c.now);
    c.advance(60_000);
    expect(s.elapsedMs()).toBe(0);
    s.input("h");
    c.advance(30_000);
    expect(s.elapsedMs()).toBe(30_000);
    expect(s.phase).toBe("writing");
  });

  it("meets a minutes goal by elapsed time", () => {
    const c = clock();
    const s = new Session({ ...DEFAULT_SETTINGS, goalType: "minutes", minutes: 1 }, c.now);
    s.input("a");
    c.advance(59_999);
    expect(s.goalMet()).toBe(false);
    c.advance(1);
    expect(s.goalMet()).toBe(true);
  });

  it("meets a words goal by word count", () => {
    const s = new Session({ ...DEFAULT_SETTINGS, goalType: "words", words: 50 });
    s.input("word ".repeat(49));
    expect(s.goalMet()).toBe(false);
    expect(s.progress()).toBeCloseTo(0.98);
    s.input("word ".repeat(50));
    expect(s.goalMet()).toBe(true);
  });

  it("losing clears the draft and ignores further input", () => {
    const s = new Session(DEFAULT_SETTINGS);
    s.input("precious words");
    s.lose();
    expect(s.text).toBe("");
    s.input("more");
    expect(s.text).toBe("");
    expect(s.goalMet()).toBe(false);
  });
});
