import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HardcoreGuard, shouldBlockInput, shouldBlockKey, type KeyLike } from "../src/hardcore";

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

describe("HardcoreGuard.enforce", () => {
  let el: HTMLTextAreaElement;
  let guard: HardcoreGuard;
  beforeEach(() => {
    el = document.createElement("textarea");
    document.body.append(el);
    guard = new HardcoreGuard(el);
    guard.attach();
  });
  afterEach(() => {
    guard.detach();
    el.remove();
  });

  it("accepts appended text", () => {
    el.value = "hello";
    expect(guard.enforce()).toBe(true);
    el.value = "hello world";
    expect(guard.enforce()).toBe(true);
  });

  it("reverts deletions and rewrites", () => {
    el.value = "hello world";
    guard.enforce();
    el.value = "hello worl";
    expect(guard.enforce()).toBe(false);
    expect(el.value).toBe("hello world");
    el.value = "HELLO world!";
    expect(guard.enforce()).toBe(false);
    expect(el.value).toBe("hello world");
  });

  it("lets an in-progress IME composition change, but not committed text", () => {
    el.value = "hi ";
    guard.enforce();
    el.dispatchEvent(new CompositionEvent("compositionstart"));
    el.value = "hi wor";
    guard.enforce();
    el.value = "hi wo"; // backspace within the composing word
    expect(guard.enforce()).toBe(true);
    el.value = "hi"; // reaches into committed text
    expect(guard.enforce()).toBe(false);
    expect(el.value).toBe("hi ");
  });

  it("does nothing once detached", () => {
    el.value = "abc";
    guard.enforce();
    guard.detach();
    el.value = "";
    expect(guard.enforce()).toBe(true);
    expect(el.value).toBe("");
  });
});
