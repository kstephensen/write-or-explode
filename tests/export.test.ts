import { describe, expect, it } from "vitest";
import { draftDocName, draftFileContent, draftFilename, mimeFor } from "../src/done/export";
import { clearCompletedDraft, loadCompletedDraft, migrateLegacyKeys, saveCompletedDraft } from "../src/lib/storage";

const date = new Date(2026, 11, 14, 9, 30);

describe("draftDocName", () => {
  it("is the date and the title, or Draft", () => {
    const d = new Date(2026, 11, 14, 10);
    expect(draftDocName("  The Harbor ", d)).toBe("2026-12-14 The Harbor");
    expect(draftDocName("", d)).toBe("2026-12-14 Draft");
  });
});

describe("draftFilename", () => {
  it("uses the date and slugified title", () => {
    expect(draftFilename("On the Usefulness of Boredom!", date, "md")).toBe("2026-12-14-on-the-usefulness-of-boredom.md");
  });
  it("falls back to 'draft'", () => {
    expect(draftFilename("", date, "md")).toBe("2026-12-14-draft.md");
    expect(draftFilename("???", date, "txt")).toBe("2026-12-14-draft.txt");
  });
});

describe("draftFileContent", () => {
  it("puts the title as an H1 in markdown", () => {
    expect(draftFileContent("Body text.", "My Title", "md")).toBe("# My Title\n\nBody text.\n");
  });
  it("puts the title as a plain first line in txt", () => {
    expect(draftFileContent("Body text.", "My Title", "txt")).toBe("My Title\n\nBody text.\n");
  });
  it("separates paragraphs with a blank line", () => {
    expect(draftFileContent("One.\nTwo.\n\n\nThree.", "T", "md")).toBe("# T\n\nOne.\n\nTwo.\n\nThree.\n");
    expect(draftFileContent("One.\nTwo.", "", "txt")).toBe("One.\n\nTwo.\n");
  });
  it("omits the title line when empty and normalises trailing whitespace", () => {
    expect(draftFileContent("Body\n\n  ", "", "md")).toBe("Body\n");
  });
});

describe("mimeFor", () => {
  it("is text/markdown for .md and text/plain for .txt", () => {
    expect(mimeFor("md")).toBe("text/markdown");
    expect(mimeFor("txt")).toBe("text/plain");
  });
});

describe("completed draft storage", () => {
  it("round-trips and clears", () => {
    localStorage.clear();
    expect(loadCompletedDraft()).toBeNull();
    saveCompletedDraft({ text: "t", title: "x", completedAt: "2026-12-14T00:00:00Z", elapsedMs: 5, words: 1 });
    expect(loadCompletedDraft()).toEqual({ text: "t", title: "x", completedAt: "2026-12-14T00:00:00Z", elapsedMs: 5, words: 1 });
    clearCompletedDraft();
    expect(loadCompletedDraft()).toBeNull();
  });
  it("counts the text for drafts saved without a word count", () => {
    localStorage.setItem("woe.completedDraft", JSON.stringify({ text: "three little words", elapsedMs: 5 }));
    expect(loadCompletedDraft()?.words).toBe(3);
  });
  it("ignores malformed data", () => {
    localStorage.setItem("woe.completedDraft", JSON.stringify({ nope: 1 }));
    expect(loadCompletedDraft()).toBeNull();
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
