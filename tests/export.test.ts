import { describe, expect, it } from "vitest";
import { draftFileContent, draftFilename } from "../src/export";
import { clearCompletedDraft, loadCompletedDraft, saveCompletedDraft } from "../src/storage";

const date = new Date(2026, 11, 14, 9, 30);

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
  it("omits the title line when empty and normalises trailing whitespace", () => {
    expect(draftFileContent("Body\n\n  ", "", "md")).toBe("Body\n");
  });
});

describe("completed draft storage", () => {
  it("round-trips and clears", () => {
    localStorage.clear();
    expect(loadCompletedDraft()).toBeNull();
    saveCompletedDraft({ text: "t", title: "x", completedAt: "2026-12-14T00:00:00Z", elapsedMs: 5 });
    expect(loadCompletedDraft()).toEqual({ text: "t", title: "x", completedAt: "2026-12-14T00:00:00Z", elapsedMs: 5 });
    clearCompletedDraft();
    expect(loadCompletedDraft()).toBeNull();
  });
  it("ignores malformed data", () => {
    localStorage.setItem("forward.completedDraft", JSON.stringify({ nope: 1 }));
    expect(loadCompletedDraft()).toBeNull();
  });
});
