import { describe, expect, it } from "vitest";
import type { Typo } from "../src/spell/checker";
import {
  applyDecisions,
  back,
  currentIndex,
  currentItem,
  decide,
  editableSpan,
  isDone,
  rewrite,
  startReview,
  describeTally,
  tally,
  applyWithMarks,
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
    expect(r.undone).toEqual({ item: 0, decision: { kind: "add" } });
    expect(currentIndex(r.state)).toBe(0);
    expect(back(r.state).undone).toBeNull();
    s = r.state;
    expect(s.steps).toEqual([]);
  });

  it("treats an empty or unchanged fix as keep", () => {
    expect(decide(startReview(items), { kind: "fix", replacement: "" }).steps[0]).toEqual({ item: 0, decision: { kind: "keep" } });
    expect(decide(startReview(items), { kind: "fix", replacement: "Teh" }).steps[0]).toEqual({ item: 0, decision: { kind: "keep" } });
  });

  it("applies fixes to every occurrence, matching case", () => {
    let s = decide(startReview(items), { kind: "fix", replacement: "the" });
    s = decide(s, { kind: "fix", replacement: "brown" });
    expect(applyDecisions(text, s)).toBe("The cat saw the dog. A brown fox. THE END");
    expect(tally(s)).toEqual({ fixed: 2, deleted: 0, kept: 0, added: 0, edited: 0 });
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
    expect(tally(s)).toEqual({ fixed: 0, deleted: 0, kept: 1, added: 1, edited: 0 });
  });

  it("deletes a word with one neighbouring space", () => {
    const del = (t: string, word: string) => {
      const occurrences = [...t.matchAll(new RegExp(`\\b${word}\\b`, "gi"))].map((m) => ({
        start: m.index!,
        end: m.index! + m[0].length,
      }));
      return applyDecisions(t, decide(startReview([{ key: word, word, occurrences }]), { kind: "delete" }));
    };
    expect(del("a teh b", "teh")).toBe("a b");
    expect(del("a teh, b", "teh")).toBe("a, b");
    expect(del("the end teh.", "teh")).toBe("the end.");
    expect(del("teh", "teh")).toBe("");
    expect(del("Teh cat sat. Teh dog ran", "teh")).toBe("Cat sat. Dog ran");
    expect(del("a teh teh b", "teh")).toBe("a b");
    expect(del("line one\nTeh next", "teh")).toBe("line one\nNext");
  });

  it("describes the tally without zeros", () => {
    expect(describeTally({ fixed: 3, deleted: 1, kept: 0, added: 2, edited: 0 })).toBe("3 fixed · 1 deleted · 2 added to dictionary");
    expect(describeTally({ fixed: 1, deleted: 0, kept: 0, added: 0, edited: 1 })).toBe("1 fixed · 1 edited by hand");
    expect(describeTally({ fixed: 0, deleted: 0, kept: 0, added: 0, edited: 0 })).toBe("");
  });

  it("reports where each fix landed in the new text", () => {
    let s = decide(startReview(items), { kind: "fix", replacement: "the" });
    s = decide(s, { kind: "fix", replacement: "brown" });
    const { text: out, marks } = applyWithMarks(text, s);
    expect(marks.map((m) => out.slice(m.start, m.end))).toEqual(["The", "the", "brown", "THE"]);
  });

  describe("editing a sentence by hand", () => {
    const occ = (t: string, w: string, from = 0) => {
      const start = t.indexOf(w, from);
      return { start, end: start + w.length };
    };
    const sentence = (t: string, w: string) => {
      const start = t.indexOf(w);
      return { start, end: start + w.length };
    };

    const t = "I like it. What about that personni laty? Yes.";
    const typos: Typo[] = [
      { key: "personni", word: "personni", occurrences: [occ(t, "personni")] },
      { key: "laty", word: "laty", occurrences: [occ(t, "laty")] },
    ];

    it("settles every misspelling inside the edit", () => {
      let s = startReview(typos);
      const b = sentence(t, "What about that personni laty?");
      const span = editableSpan(t, s, b.start, b.end);
      expect(span.text).toBe("What about that personni laty?");
      s = rewrite(s, span, "What about that personality?");
      expect(isDone(s)).toBe(true);
      expect(applyDecisions(t, s)).toBe("I like it. What about that personality? Yes.");
      expect(tally(s)).toEqual({ fixed: 0, deleted: 0, kept: 0, added: 0, edited: 1 });
    });

    it("skips a later item only when the edit covers it", () => {
      const t2 = "The personni laty. Another laty here.";
      let s = startReview([
        { key: "personni", word: "personni", occurrences: [occ(t2, "personni")] },
        { key: "laty", word: "laty", occurrences: [occ(t2, "laty"), occ(t2, "laty", 20)] },
      ]);
      const b = sentence(t2, "The personni laty.");
      s = rewrite(s, editableSpan(t2, s, b.start, b.end), "The personality.");
      expect(currentItem(s)?.key).toBe("laty");
      expect(currentItem(s)?.occurrences).toEqual([occ(t2, "laty", 20)]);
      s = decide(s, { kind: "fix", replacement: "lady" });
      expect(isDone(s)).toBe(true);
      expect(applyDecisions(t2, s)).toBe("The personality. Another lady here.");
    });

    it("keeps the current item when it also appears outside the edit", () => {
      const t2 = "A teh b. C teh d.";
      let s = startReview([{ key: "teh", word: "teh", occurrences: [occ(t2, "teh"), occ(t2, "teh", 5)] }]);
      const b = sentence(t2, "A teh b.");
      s = rewrite(s, editableSpan(t2, s, b.start, b.end), "A the b.");
      expect(currentIndex(s)).toBe(0);
      expect(currentItem(s)?.occurrences).toEqual([occ(t2, "teh", 5)]);
      s = decide(s, { kind: "fix", replacement: "tea" });
      expect(applyDecisions(t2, s)).toBe("A the b. C tea d.");
    });

    it("shows earlier fixes in the text to edit, and doesn't apply them twice", () => {
      const t2 = "Teh personni laty.";
      let s = startReview([
        { key: "teh", word: "Teh", occurrences: [occ(t2, "Teh")] },
        { key: "personni", word: "personni", occurrences: [occ(t2, "personni")] },
        { key: "laty", word: "laty", occurrences: [occ(t2, "laty")] },
      ]);
      s = decide(s, { kind: "fix", replacement: "the" });
      const span = editableSpan(t2, s, 0, t2.length);
      expect(span.text).toBe("The personni laty.");
      s = rewrite(s, span, "The personality.");
      expect(isDone(s)).toBe(true);
      expect(applyDecisions(t2, s)).toBe("The personality.");
    });

    it("widens the span to take in an earlier deletion that crosses it", () => {
      const t2 = "one teh two";
      let s = startReview([{ key: "teh", word: "teh", occurrences: [occ(t2, "teh")] }]);
      s = decide(s, { kind: "delete" }); // removes "teh " (4..8)
      const span = editableSpan(t2, s, 0, 7); // "one teh"
      expect(span).toEqual({ start: 0, end: 8, text: "one " });
      s = rewrite(s, span, "one, ");
      expect(applyDecisions(t2, s)).toBe("one, two");
    });

    it("goes back by undoing the edit", () => {
      let s = startReview(typos);
      const b = sentence(t, "What about that personni laty?");
      s = rewrite(s, editableSpan(t, s, b.start, b.end), "What about that personality?");
      const r = back(s);
      expect(r.undone).toEqual({ rewrite: { ...b, text: "What about that personality?" } });
      expect(currentItem(r.state)?.key).toBe("personni");
      const s2 = decide(r.state, { kind: "keep" });
      expect(currentItem(s2)?.key).toBe("laty");
    });

    it("ignores an unchanged edit", () => {
      const s = startReview(typos);
      const span = editableSpan(t, s, 0, 10);
      expect(rewrite(s, span, span.text)).toBe(s);
    });
  });
});
