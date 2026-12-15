import { describe, expect, it } from "vitest";
import { formatDuration, isoDate, slugify, visibleTail, wordCount } from "../src/lib/text";

describe("wordCount", () => {
  it("counts whitespace-separated words", () => {
    expect(wordCount("")).toBe(0);
    expect(wordCount("   \n ")).toBe(0);
    expect(wordCount("one")).toBe(1);
    expect(wordCount("  one two\nthree\tfour  ")).toBe(4);
    expect(wordCount("don't stop—ever")).toBe(2);
  });
});

describe("slugify", () => {
  it("produces url-safe slugs", () => {
    expect(slugify("Hello, World!")).toBe("hello-world");
    expect(slugify("  Café   déjà vu ")).toBe("cafe-deja-vu");
    expect(slugify("!!!")).toBe("");
    expect(slugify("a".repeat(100)).length).toBe(60);
  });
});

describe("isoDate", () => {
  it("formats local dates", () => {
    expect(isoDate(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});

describe("formatDuration", () => {
  it("formats m:ss and h:mm:ss", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(65_000)).toBe("1:05");
    expect(formatDuration(3_725_000)).toBe("1:02:05");
  });
});

describe("visibleTail", () => {
  it("shows only the current line, capped", () => {
    expect(visibleTail("first line\nsecond")).toBe("second");
    expect(visibleTail("x".repeat(100), 80)).toBe("x".repeat(80));
    expect(visibleTail("ends with newline\n")).toBe("");
  });
});
