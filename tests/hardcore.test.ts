import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { richEditable } from "../src/writing/editor";
import { HardcoreGuard, shouldBlockInput, shouldBlockKey, textareaEditable, type KeyLike } from "../src/writing/hardcore";
import { readText, renderText } from "../src/lib/richtext";

const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("shouldBlockKey", () => {
  it.each(["Backspace", "Delete", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", "Tab"])(
    "blocks %s, with or without modifiers",
    (k) => {
      expect(shouldBlockKey(key(k))).toBe(true);
      expect(shouldBlockKey(key(k, { ctrlKey: true }))).toBe(true);
      expect(shouldBlockKey(key(k, { metaKey: true }))).toBe(true);
      expect(shouldBlockKey(key(k, { altKey: true }))).toBe(true);
      expect(shouldBlockKey(key(k, { shiftKey: true }))).toBe(true);
    },
  );

  it.each(["z", "y", "x", "a", "v", "Z", "V"])("blocks Cmd/Ctrl+%s", (k) => {
    expect(shouldBlockKey(key(k, { metaKey: true }))).toBe(true);
    expect(shouldBlockKey(key(k, { ctrlKey: true }))).toBe(true);
    expect(shouldBlockKey(key(k, { metaKey: true, shiftKey: true }))).toBe(true);
  });

  it.each(["h", "k", "d", "b", "f", "e"])("blocks macOS Ctrl+%s editing bindings", (k) => {
    expect(shouldBlockKey(key(k, { ctrlKey: true }))).toBe(true);
  });

  it("allows ordinary typing", () => {
    for (const k of ["a", "Z", " ", "Enter", ".", "é", "Shift", "Dead"]) {
      expect(shouldBlockKey(key(k, { shiftKey: k === "Z" }))).toBe(false);
    }
    expect(shouldBlockKey(key("c", { metaKey: true }))).toBe(false); // copy is harmless
    expect(shouldBlockKey(key("a", { altKey: true }))).toBe(false); // Option+a = å
  });
});

describe("shouldBlockInput", () => {
  it.each([
    "deleteContentBackward",
    "deleteContentForward",
    "deleteWordBackward",
    "deleteWordForward",
    "deleteSoftLineBackward",
    "deleteHardLineBackward",
    "deleteByCut",
    "deleteByDrag",
    "historyUndo",
    "historyRedo",
    "insertFromPaste",
    "insertFromDrop",
    "insertReplacementText",
  ])("blocks %s", (t) => expect(shouldBlockInput(t)).toBe(true));

  it.each(["insertText", "insertLineBreak", "insertParagraph", "insertCompositionText"])("allows %s", (t) =>
    expect(shouldBlockInput(t)).toBe(false),
  );
});

describe("HardcoreGuard.enforce (contenteditable)", () => {
  let el: HTMLDivElement;
  let guard: HardcoreGuard;
  const set = (t: string) => renderText(el, t);
  beforeEach(() => {
    el = document.createElement("div");
    el.contentEditable = "true";
    document.body.append(el);
    renderText(el, "");
    guard = new HardcoreGuard(richEditable(el));
    guard.attach();
  });
  afterEach(() => {
    guard.detach();
    el.remove();
  });

  it("accepts appended text and new paragraphs", () => {
    set("hello");
    expect(guard.enforce()).toBe(true);
    set("hello world\nnext");
    expect(guard.enforce()).toBe(true);
  });

  it("reverts deletions and rewrites", () => {
    set("hello world\nsecond");
    guard.enforce();
    set("hello world\nsecon");
    expect(guard.enforce()).toBe(false);
    expect(readText(el)).toBe("hello world\nsecond");
    set("HELLO world\nsecond!");
    expect(guard.enforce()).toBe(false);
    expect(readText(el)).toBe("hello world\nsecond");
  });

  it("lets an in-progress IME composition change, but not committed text", () => {
    set("hi ");
    guard.enforce();
    el.dispatchEvent(new CompositionEvent("compositionstart"));
    set("hi wor");
    guard.enforce();
    set("hi wo"); // backspace within the composing word
    expect(guard.enforce()).toBe(true);
    set("hi"); // reaches into committed text
    expect(guard.enforce()).toBe(false);
    expect(readText(el)).toBe("hi ");
  });

  it("does nothing once detached", () => {
    set("abc");
    guard.enforce();
    guard.detach();
    set("");
    expect(guard.enforce()).toBe(true);
    expect(readText(el)).toBe("");
  });
});

describe("HardcoreGuard.enforce (textarea)", () => {
  it("works with the textarea adapter too", () => {
    const ta = document.createElement("textarea");
    document.body.append(ta);
    const guard = new HardcoreGuard(textareaEditable(ta));
    guard.attach();
    ta.value = "abc";
    guard.enforce();
    ta.value = "ab";
    expect(guard.enforce()).toBe(false);
    expect(ta.value).toBe("abc");
    guard.detach();
    ta.remove();
  });
});
