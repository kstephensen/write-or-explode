import { beforeEach, describe, expect, it } from "vitest";
import { caretAtEnd, caretOffset, caretToEnd, isCanonical, normalize, readText, renderText, setCaret } from "../src/lib/richtext";

let root: HTMLDivElement;
beforeEach(() => {
  document.body.innerHTML = "";
  root = document.createElement("div");
  root.contentEditable = "true";
  document.body.append(root);
});

describe("readText / renderText", () => {
  it("round-trips paragraphs, including empty ones", () => {
    for (const t of ["", "one", "one\ntwo", "a\n\nb", "trailing\n", "\nleading", "  spaced  out  "]) {
      renderText(root, t);
      expect(readText(root)).toBe(t);
      expect(isCanonical(root)).toBe(true);
    }
  });

  it("renders one div per paragraph, with <br> for empty ones", () => {
    renderText(root, "a\n\nb");
    expect(root.innerHTML).toBe("<div>a</div><div><br></div><div>b</div>");
  });

  it("reads shapes browsers produce", () => {
    root.innerHTML = "first<div>second</div><div><br></div><div>fourth</div>";
    expect(readText(root)).toBe("first\nsecond\n\nfourth");
    root.innerHTML = "<div>a<span>b</span><br></div><div>c</div>";
    expect(readText(root)).toBe("ab\nc");
    root.innerHTML = "<div><br></div>";
    expect(readText(root)).toBe("");
    root.innerHTML = "";
    expect(readText(root)).toBe("");
  });
});

describe("caret", () => {
  it("sets and reads text-model offsets across paragraphs", () => {
    renderText(root, "abc\n\nde");
    root.focus();
    for (const off of [0, 2, 3, 4, 5, 7]) {
      setCaret(root, off);
      expect(caretOffset(root)).toBe(off);
    }
  });

  it("knows when it's at the end", () => {
    renderText(root, "abc\nde");
    root.focus();
    setCaret(root, 2);
    expect(caretAtEnd(root)).toBe(false);
    caretToEnd(root);
    expect(caretAtEnd(root)).toBe(true);
    expect(caretOffset(root)).toBe(6);
  });
});

describe("normalize", () => {
  it("rewrites non-canonical DOM and keeps the caret", () => {
    root.innerHTML = "hello<div>wor<b>ld</b></div>";
    root.focus();
    const sel = getSelection()!;
    const r = document.createRange();
    r.setStart(root.querySelector("b")!.firstChild!, 1); // after "worl"
    sel.removeAllRanges();
    sel.addRange(r);
    normalize(root);
    expect(root.innerHTML).toBe("<div>hello</div><div>world</div>");
    expect(caretOffset(root)).toBe("hello\nworl".length);
  });
});
