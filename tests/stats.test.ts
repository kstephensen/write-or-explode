import { beforeEach, describe, expect, it } from "vitest";
import { currentStreak, loadHistory, recordSession, startOfWeek, wordsThisWeek, type SessionRecord } from "../src/stats";

const rec = (date: Date, won: boolean, words = 100): SessionRecord => ({
  date: date.toISOString(),
  goalType: "words",
  goalAmount: 100,
  words,
  won,
});
// Wednesday 16 Dec 2026, 15:00 local
const now = new Date(2026, 11, 16, 15, 0);
const day = (offset: number, h = 10) => new Date(2026, 11, 16 + offset, h);

describe("currentStreak", () => {
  it("is 0 with no wins", () => {
    expect(currentStreak([], now)).toBe(0);
    expect(currentStreak([rec(day(0), false)], now)).toBe(0);
  });
  it("counts consecutive days ending today", () => {
    expect(currentStreak([rec(day(0), true), rec(day(-1), true), rec(day(-2), true), rec(day(-4), true)], now)).toBe(3);
  });
  it("still counts up to yesterday if nothing won today yet", () => {
    expect(currentStreak([rec(day(-1), true), rec(day(-2), true), rec(day(0), false)], now)).toBe(2);
  });
  it("breaks on a missed day", () => {
    expect(currentStreak([rec(day(-2), true), rec(day(-3), true)], now)).toBe(0);
  });
  it("counts multiple wins on one day once", () => {
    expect(currentStreak([rec(day(0, 9), true), rec(day(0, 11), true)], now)).toBe(1);
  });
});

describe("week", () => {
  it("starts on Monday", () => {
    expect(startOfWeek(now)).toEqual(new Date(2026, 11, 14));
    expect(startOfWeek(new Date(2026, 11, 20, 23))).toEqual(new Date(2026, 11, 14)); // Sunday
    expect(startOfWeek(new Date(2026, 11, 14, 0, 1))).toEqual(new Date(2026, 11, 14));
  });
  it("sums words from won sessions this week only", () => {
    const h = [rec(day(0), true, 500), rec(day(-2), true, 300), rec(day(-3), true, 999), rec(day(0), false, 50)];
    expect(wordsThisWeek(h, now)).toBe(800);
  });
});

describe("history storage", () => {
  beforeEach(() => localStorage.clear());
  it("appends records", () => {
    recordSession(rec(day(0), true));
    recordSession(rec(day(0), false));
    expect(loadHistory()).toHaveLength(2);
  });
  it("tolerates garbage", () => {
    localStorage.setItem("forward.history", '{"x":1}');
    expect(loadHistory()).toEqual([]);
  });
});
