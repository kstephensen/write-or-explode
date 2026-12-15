import { beforeEach, describe, expect, it } from "vitest";
import { newId, stableId } from "../src/stats/ids";
import { chartData, currentStreak, dailyTotals, level, loadHistory, longestStreak, MAX_RECORDS, recordSession, saveHistory, startOfWeek, wordsThisWeek, type SessionRecord } from "../src/stats/stats";
import { isoDate } from "../src/lib/text";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

let n = 0;
const rec = (date: Date, won: boolean, words = 100): SessionRecord => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  date: date.toISOString(),
  localDate: isoDate(date),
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
  it("counts a run on the writer's local date, wherever it's viewed", () => {
    // Written "yesterday" in the writer's timezone, though the timestamp falls on today here.
    const elsewhere = { ...rec(day(0, 1), true), localDate: isoDate(day(-1)) };
    expect(currentStreak([rec(day(0), true), elsewhere], now)).toBe(2);
  });
  it("falls back to the timestamp's local date without a localDate", () => {
    const old = { ...rec(day(-1), true), localDate: "" };
    expect(currentStreak([rec(day(0), true), old], now)).toBe(2);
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
  it("uses the writer's local date at the edges of the week", () => {
    const sundayThere = { ...rec(day(-2), true, 400), localDate: "2026-12-13" }; // last week for the writer
    const mondayThere = { ...rec(day(-3), true, 70), localDate: "2026-12-14" };
    expect(wordsThisWeek([sundayThere, mondayThere], now)).toBe(70);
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
    localStorage.setItem("woe.history", '{"x":1}');
    expect(loadHistory()).toEqual([]);
    localStorage.setItem("woe.history", '[null, 3, "x", [], {"date": 5}]');
    expect(loadHistory()).toEqual([]);
  });
  it("gives new records a UUID and the local date", () => {
    const r = recordSession({ date: day(0).toISOString(), goalType: "words", goalAmount: 100, words: 120, won: true });
    expect(r.id).toMatch(UUID);
    expect(r.localDate).toBe("2026-12-16");
    expect(loadHistory()).toEqual([r]);
    expect("owner" in r).toBe(false);
  });
  it("keeps the owner it's given", () => {
    const r = recordSession({ date: day(0).toISOString(), goalType: "words", goalAmount: 100, words: 1, won: false, owner: "abcd" });
    expect(loadHistory()[0].owner).toBe("abcd");
    expect(r.owner).toBe("abcd");
  });
  it("gives old records a stable id and local date, and saves them back once", () => {
    const old = [
      { date: day(-1).toISOString(), goalType: "words", goalAmount: 100, words: 150, won: true },
      { date: day(0).toISOString(), goalType: "minutes", goalAmount: 15, words: 300, won: false },
    ];
    localStorage.setItem("woe.history", JSON.stringify(old));
    const first = loadHistory();
    expect(first.map((r) => r.id).every((id) => UUID.test(id))).toBe(true);
    expect(first[0].id).not.toBe(first[1].id);
    expect(first.map((r) => r.localDate)).toEqual(["2026-12-15", "2026-12-16"]);
    expect(first[0]).toMatchObject(old[0]);
    // Saved back: the stored records now have ids.
    expect(JSON.parse(localStorage.getItem("woe.history")!)[0].id).toBe(first[0].id);
    // Another tab (or a load whose save failed) derives exactly the same ids.
    localStorage.setItem("woe.history", JSON.stringify(old));
    expect(loadHistory().map((r) => r.id)).toEqual(first.map((r) => r.id));
  });
  it("still loads old records when saving back fails", () => {
    const old = [{ date: day(0).toISOString(), goalType: "words", goalAmount: 100, words: 150, won: true }];
    const store = new Map<string, string>([["woe.history", JSON.stringify(old)]]);
    const full = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    } as unknown as Storage;
    const a = loadHistory(full);
    expect(a).toHaveLength(1);
    expect(loadHistory(full)[0].id).toBe(a[0].id);
  });
  it("saveHistory sorts by date and keeps the newest records", () => {
    const list = Array.from({ length: MAX_RECORDS + 5 }, (_, i) => rec(new Date(Date.UTC(2026, 0, 1) + i * 60000), true));
    saveHistory([...list].reverse());
    const saved = loadHistory();
    expect(saved).toHaveLength(MAX_RECORDS);
    expect(saved[0].id).toBe(list[5].id);
    expect(saved.at(-1)!.id).toBe(list.at(-1)!.id);
  });
});

describe("ids", () => {
  it("uses crypto.randomUUID when it's there", () => {
    expect(newId({ randomUUID: () => "x", getRandomValues: crypto.getRandomValues.bind(crypto) } as never)).toBe("x");
  });
  it("falls back to getRandomValues outside secure contexts", () => {
    const id = newId({ getRandomValues: crypto.getRandomValues.bind(crypto) } as never);
    expect(id).toMatch(UUID);
    expect(id[14]).toBe("4");
  });
  it("derives the same v8 UUID from the same key", () => {
    expect(stableId("a|b")).toBe(stableId("a|b"));
    expect(stableId("a|b")).not.toBe(stableId("a|c"));
    expect(stableId("a|b")).toMatch(UUID);
    expect(stableId("a|b")[14]).toBe("8");
  });
});

describe("dailyTotals", () => {
  it("keeps words from finished drafts and counts exploded ones apart, by local date", () => {
    const elsewhere = { ...rec(day(0, 1), true, 40), localDate: isoDate(day(-1)) };
    const t = dailyTotals([rec(day(0, 9), true, 300), rec(day(0, 11), false, 80), rec(day(0, 12), true, 200), elsewhere]);
    expect(t.get(isoDate(day(0)))).toEqual({ words: 500, finished: 2, exploded: 1 });
    expect(t.get(isoDate(day(-1)))).toEqual({ words: 40, finished: 1, exploded: 0 });
  });
});

describe("longestStreak", () => {
  it("is 0 with no finished drafts", () => {
    expect(longestStreak([rec(day(0), false)])).toBe(0);
  });
  it("finds the longest run of days, even an old one", () => {
    const h = [-20, -19, -18, -17, -10, -9, -1, 0].map((o) => rec(day(o), true));
    expect(longestStreak([...h, rec(day(-16), false)])).toBe(4);
  });
  it("runs across a month end", () => {
    const h = [new Date(2026, 10, 29), new Date(2026, 10, 30), new Date(2026, 11, 1)].map((d) => rec(d, true));
    expect(longestStreak(h)).toBe(3);
  });
});

describe("level", () => {
  it("steps at 250, 500 and 1,000 words", () => {
    expect([0, 1, 249, 250, 499, 500, 999, 1000, 5000].map(level)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });
});

describe("chartData", () => {
  const h = [rec(day(0), true, 300), rec(day(-1), true, 1200), rec(day(-1), false), rec(day(-3), false), rec(day(-400), true, 9000)];
  const data = chartData(h, now);

  it("has 26 weeks, Monday first, stopping at today", () => {
    expect(data.weeks).toHaveLength(26);
    expect(data.weeks[0][0].day).toBe("2026-06-22"); // a Monday, 25 weeks before Mon 14 Dec
    expect(data.weeks.slice(0, 25).every((w) => w.length === 7)).toBe(true);
    expect(data.weeks[25].map((c) => c.day)).toEqual(["2026-12-14", "2026-12-15", "2026-12-16"]);
    expect(data.today).toBe("2026-12-16");
  });
  it("shades each day and totals the weeks shown", () => {
    const cell = (d: string) => data.weeks.flat().find((c) => c.day === d)!;
    expect(cell("2026-12-15")).toMatchObject({ words: 1200, finished: 1, exploded: 1, level: 4 });
    expect(cell("2026-12-13")).toMatchObject({ words: 0, finished: 0, exploded: 1, level: 0 });
    expect(data).toMatchObject({ words: 1500, finished: 2, exploded: 2, best: { day: "2026-12-15", words: 1200 } });
    expect(data).toMatchObject({ currentStreak: 2, longestStreak: 2 });
  });
  it("gives a tie for best day to the most recent day", () => {
    const tied = chartData([rec(day(-5), true, 800), rec(day(-2), true, 800), rec(day(-1), true, 300)], now);
    expect(tied.best).toEqual({ day: isoDate(day(-2)), words: 800 });
  });
  it("labels the first week of each month", () => {
    expect(data.months.map((m) => m.week)).toEqual([2, 6, 11, 15, 19, 24]);
  });
});
