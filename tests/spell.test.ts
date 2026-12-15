import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findWords, sentenceAround, sentenceBounds } from "../src/spell/tokens";
import { adjacentKeys, confidentFix, matchCase, rankSuggestions, splitCandidates, typoDistance } from "../src/spell/rank";
import { createChecker } from "../src/spell/checker";

const dir = `${process.cwd()}/node_modules/dictionary-en/`;
const aff = readFileSync(`${dir}index.aff`, "utf8");
const dic = readFileSync(`${dir}index.dic`, "utf8");
const checker = createChecker(aff, dic);

describe("findWords", () => {
  const words = (t: string) => findWords(t).map((w) => w.word);

  it("finds words with offsets", () => {
    const [a, b] = findWords("Hello wrold");
    expect(a).toEqual({ start: 0, end: 5, word: "Hello" });
    expect(b).toEqual({ start: 6, end: 11, word: "wrold" });
  });

  it("keeps inner apostrophes and splits hyphens", () => {
    expect(words("don't I’m well-known students'")).toEqual(["don't", "I’m", "well", "known", "students"]);
  });

  it("skips URLs, emails, numbers, single letters and acronyms", () => {
    expect(words("see https://exmple.com and www.foo.org or me@exmple.com")).toEqual(["see", "and", "or"]);
    expect(words("in 2026 we had 3rd place a b NASA HTML ok")).toEqual(["in", "we", "had", "place", "ok"]);
  });
});

describe("sentenceBounds", () => {
  it("spans the whole sentence, full stop included", () => {
    const t = "First one. Here is teh typo! And more.";
    const i = t.indexOf("teh");
    const b = sentenceBounds(t, i, i + 3);
    expect(t.slice(b.start, b.end)).toBe("Here is teh typo!");
  });
});

describe("sentenceAround", () => {
  it("returns the sentence containing the word", () => {
    const t = "First one. Here is teh typo! And more.";
    const i = t.indexOf("teh");
    expect(sentenceAround(t, i, i + 3)).toEqual({ before: "Here is ", word: "teh", after: " typo!" });
  });

  it("stops at paragraph breaks and trims long context", () => {
    const t = "line one\nword ".repeat(1) + "x ".repeat(200) + "teh " + "y ".repeat(200);
    const i = t.indexOf("teh");
    const s = sentenceAround(t, i, i + 3, 40);
    expect(s.before.startsWith("…")).toBe(true);
    expect(s.after.endsWith("…")).toBe(true);
    expect(s.before.length + s.after.length).toBeLessThanOrEqual(40);
  });
});

describe("ranking", () => {
  it("knows neighbouring keys", () => {
    expect(adjacentKeys("g", "h")).toBe(true);
    expect(adjacentKeys("h", "n")).toBe(true);
    expect(adjacentKeys("a", "p")).toBe(false);
  });

  it("charges less for typing slips than for other edits", () => {
    expect(typoDistance("teh", "the")).toBeLessThan(typoDistance("teh", "ten"));
    expect(typoDistance("realy", "really")).toBeLessThan(typoDistance("realy", "ready"));
    expect(typoDistance("dont", "don't")).toBeLessThan(typoDistance("dont", "done"));
  });

  it("splits run-together words", () => {
    expect(splitCandidates("andthe", (w) => ["and", "the", "an", "dt"].includes(w))).toEqual(["and the"]);
  });

  it("puts the likely fix first", () => {
    const best = (w: string) => checker.suggest(w)[0];
    expect(best("teh")).toBe("the");
    expect(best("brwon")).toBe("brown");
    expect(best("realy")).toBe("really");
    expect(best("andthe")).toBe("and the");
    expect(best("tge")).toBe("the");
    expect(best("thier")).toBe("their");
    expect(best("becuase")).toBe("because");
    expect(best("dont")).toBe("don't");
    expect(checker.suggest("teh").length).toBeLessThanOrEqual(3);
  });

  it("keeps a word's own case for dictionary proper nouns", () => {
    expect(rankSuggestions("pariss", ["Paris"], () => false)).toEqual(["Paris"]);
  });

  it("matches the case of what was typed", () => {
    expect(matchCase("Teh", "the")).toBe("The");
    expect(matchCase("TEH", "the")).toBe("THE");
    expect(matchCase("teh", "the")).toBe("the");
    expect(matchCase("pariss", "Paris")).toBe("Paris");
  });
});

describe("checker", () => {
  it("groups misspellings case-insensitively in order", () => {
    const typos = checker.findTypos("Teh cat saw teh dog. A brwon fox. Paris is nice.");
    expect(typos.map((t) => t.key)).toEqual(["teh", "brwon"]);
    expect(typos[0].word).toBe("Teh");
    expect(typos[0].occurrences).toEqual([
      { start: 0, end: 3 },
      { start: 12, end: 15 },
    ]);
  });

  it("accepts curly apostrophes", () => {
    expect(checker.findTypos("I’m sure it’s fine, isn’t it")).toEqual([]);
    expect(checker.suggest("dont’")).toBeDefined();
  });

  it("learns personal words and forgets them again", () => {
    const c = createChecker(aff, dic, ["Kasen"]);
    expect(c.findTypos("Kasen wrote Zorblax")).toHaveLength(1);
    c.add("Zorblax");
    expect(c.findTypos("Kasen wrote Zorblax")).toHaveLength(0);
    c.remove("Zorblax");
    expect(c.findTypos("Kasen wrote Zorblax")).toHaveLength(1);
  });

  it("catches a space typed in the wrong place", () => {
    const pairs = (t: string) => checker.findTypos(t).map((x) => [x.word, x.suggestions?.[0] ?? checker.suggest(x.word)[0]]);
    expect(pairs("That's kindo f crazy that you think that yo!")).toEqual([["kindo f", "kind of"]]);
    expect(pairs("It was kin dof strange")).toEqual([["kin dof", "kind of"]]);
    expect(pairs("Over th e hill")).toEqual([["th e", "the"]]);
    expect(pairs("Kindo f odd")).toEqual([["Kindo f", "Kind of"]]);
  });

  it("still prefers a plain fix when it's the likelier typo", () => {
    const typos = checker.findTypos("I saw a teh cat");
    expect(typos.map((t) => t.word)).toEqual(["teh"]);
    expect(checker.suggest("teh")[0]).toBe("the");
  });

  it("doesn't flag ordinary single letters on their own", () => {
    expect(checker.findTypos("Plan B and option C are fine, i think")).toEqual([]);
  });

  it("auto-fixes only clear one-slip typos", () => {
    const auto = (w: string) => confidentFix(w, checker.suggest(w));
    const sure: Record<string, string> = {
      teh: "the", brwon: "brown", realy: "really", becuase: "because", recieve: "receive", thier: "their",
      tge: "the", abuot: "about", adn: "and", taht: "that", siad: "said", dont: "don't", alot: "a lot",
      wont: "won't", goign: "going", somthing: "something", whcih: "which", peopel: "people", cuold: "could",
      woudl: "would", wrok: "work", knwo: "know", yuo: "you", andthe: "and the", untill: "until",
    };
    for (const [typo, fix] of Object.entries(sure)) expect(auto(typo), typo).toBe(fix);
    // Capitalised at the start of a sentence: same answer (case is matched when applied).
    expect(auto("Teh")).toBe("the");
    expect(auto("Thier")).toBe("their");
    // Ambiguous, unusual or far-off: left for the review.
    for (const typo of ["wierd", "evry", "jumpd", "waht", "wiht", "tiem", "thnk", "definately", "Kasen", "Zorblax"]) {
      expect(auto(typo), typo).toBeNull();
    }
  });

  it("doesn't split into junk fragments", () => {
    expect(checker.suggest("taht")).not.toContain("ta ht");
    expect(checker.suggest("cuold")).not.toContain("cu old");
  });
});
