import { describe, expect, it } from "vitest";
import type { Typo } from "../src/spell/checker";
import {
  applyDecisions,
  back,
  currentIndex,
  currentItem,
  decide,
  isDone,
  startReview,
  tally,
} from "../src/review/model";

const text = "Teh cat saw teh dog. A brwon fox. TEH END";
const at = (w: string, from = 0) => {
  const start = text.indexOf(w, from);
  return { start, end: start + w.length };
};
const items: Typo[] = [
  { key: "teh", word: "Teh", occurrences: [at("Teh"), at("teh"), at("TEH")] },
  { key: "brwon", word: "brwon", occurrences: [at("brwon")] },
];

describe("review model", () => {
  it("steps through items", () => {
    let s = startReview(items);
    expect(currentIndex(s)).toBe(0);
    expect(currentItem(s)?.key).toBe("teh");
    s = decide(s, { kind: "fix", replacement: "the" });
    expect(currentItem(s)?.key).toBe("brwon");
    s = decide(s, { kind: "keep" });
    expect(isDone(s)).toBe(true);
    expect(currentItem(s)).toBeNull();
    expect(decide(s, { kind: "keep" })).toBe(s);
  });

  it("goes back by undoing the last decision", () => {
    let s = decide(startReview(items), { kind: "add" });
    const r = back(s);
    expect(r.undone).toEqual({ kind: "add" });
    expect(currentIndex(r.state)).toBe(0);
    expect(back(r.state).undone).toBeNull();
    s = r.state;
    expect(s.decisions).toEqual([]);
  });

  it("treats an empty or unchanged fix as keep", () => {
    expect(decide(startReview(items), { kind: "fix", replacement: "" }).decisions[0]).toEqual({ kind: "keep" });
    expect(decide(startReview(items), { kind: "fix", replacement: "Teh" }).decisions[0]).toEqual({ kind: "keep" });
  });

  it("applies fixes to every occurrence, matching case", () => {
    let s = decide(startReview(items), { kind: "fix", replacement: "the" });
    s = decide(s, { kind: "fix", replacement: "brown" });
    expect(applyDecisions(text, s)).toBe("The cat saw the dog. A brown fox. THE END");
    expect(tally(s)).toEqual({ fixed: 2, kept: 0, added: 0 });
  });

  it("handles replacements of different lengths", () => {
    const t = "andthe end andthe";
    const s = decide(
      startReview([{ key: "andthe", word: "andthe", occurrences: [{ start: 0, end: 6 }, { start: 11, end: 17 }] }]),
      { kind: "fix", replacement: "and the" },
    );
    expect(applyDecisions(t, s)).toBe("and the end and the");
  });

  it("leaves kept and added words alone", () => {
    let s = decide(startReview(items), { kind: "keep" });
    s = decide(s, { kind: "add" });
    expect(applyDecisions(text, s)).toBe(text);
    expect(tally(s)).toEqual({ fixed: 0, kept: 1, added: 1 });
  });
});
