/**
 * A plain-text editing surface built on contenteditable, with one <div> per
 * paragraph so CSS can add "space after paragraph". (A <textarea> can't
 * style individual paragraphs.)
 *
 * The text model is plain text with paragraphs separated by "\n". The DOM is
 * kept in a canonical shape: the root holds only <div> children, each with
 * text (or a single <br> when empty).
 */

const BLOCK = new Set(["DIV", "P"]);

function isBlock(n: Node): n is HTMLElement {
  return n.nodeType === Node.ELEMENT_NODE && BLOCK.has((n as Element).tagName);
}

/** Text of one paragraph element: <br> is a line break, a trailing placeholder <br> is ignored. */
function paragraphText(el: Node): string {
  let s = "";
  const walk = (n: Node) => {
    for (const c of Array.from(n.childNodes)) {
      if (c.nodeType === Node.TEXT_NODE) s += (c as Text).data;
      else if (c.nodeName === "BR") s += "\n";
      else if (isBlock(c)) {
        if (s && !s.endsWith("\n")) s += "\n";
        walk(c);
      } else walk(c);
    }
  };
  walk(el);
  return s.endsWith("\n") ? s.slice(0, -1) : s;
}

/**
 * Group the root's children into paragraphs: each block element is one;
 * runs of inline nodes (bare text, <br>, spans) between blocks form another.
 */
function groups(root: HTMLElement): Node[][] {
  const out: Node[][] = [];
  let inline: Node[] = [];
  for (const c of Array.from(root.childNodes)) {
    if (isBlock(c)) {
      if (inline.length) out.push(inline);
      inline = [];
      out.push([c]);
    } else {
      inline.push(c);
    }
  }
  if (inline.length) out.push(inline);
  return out;
}

function groupText(g: Node[]): string {
  if (g.length === 1 && isBlock(g[0])) return paragraphText(g[0]);
  const holder = document.createElement("div");
  g.forEach((n) => holder.append(n.cloneNode(true)));
  return paragraphText(holder);
}

/** Read the plain-text model from an editor root. Works when hidden, too (no layout needed). */
export function readText(root: HTMLElement): string {
  const parts = groups(root).map(groupText);
  if (parts.length === 1 && parts[0] === "") return "";
  return parts.join("\n");
}

function paragraph(line: string): HTMLDivElement {
  const div = document.createElement("div");
  if (line) div.textContent = line;
  else div.append(document.createElement("br"));
  return div;
}

/** Replace the editor's content with `text`, one <div> per paragraph. */
export function renderText(root: HTMLElement, text: string): void {
  root.replaceChildren(...text.split("\n").map(paragraph));
}

/** True when the DOM is in canonical shape: only <div> children, each holding only text or one <br>. */
export function isCanonical(root: HTMLElement): boolean {
  if (root.childNodes.length === 0) return false;
  for (const c of Array.from(root.childNodes)) {
    if (c.nodeName !== "DIV") return false;
    const kids = Array.from(c.childNodes);
    if (kids.length === 0) return false;
    const onlyBr = kids.length === 1 && kids[0].nodeName === "BR";
    if (!onlyBr && !kids.every((k) => k.nodeType === Node.TEXT_NODE)) return false;
  }
  return true;
}

// ---------- Caret, as an offset into the text model ----------

function paragraphs(root: HTMLElement): HTMLElement[] {
  return Array.from(root.children) as HTMLElement[];
}

/** Offset of (node, offset) within the text model. Handles non-canonical DOM too. */
export function offsetOf(root: HTMLElement, node: Node, offset: number): number {
  const gs = groups(root);
  if (node === root) {
    // A position between root children: sum the paragraphs fully before it.
    const target = root.childNodes[offset] ?? null;
    let pos = 0;
    for (const g of gs) {
      if (target && g.includes(target)) return pos;
      pos += groupText(g).length + 1;
    }
    return Math.max(0, pos - 1);
  }
  let pos = 0;
  for (const g of gs) {
    if (g.some((n) => n === node || n.contains(node))) {
      const r = document.createRange();
      r.setStartBefore(g[0]);
      r.setEnd(node, offset);
      return pos + r.toString().length;
    }
    pos += groupText(g).length + 1;
  }
  return readText(root).length;
}

export function caretOffset(root: HTMLElement): number | null {
  const sel = root.ownerDocument.getSelection();
  if (!sel || sel.rangeCount === 0 || !root.contains(sel.focusNode)) return null;
  return offsetOf(root, sel.focusNode!, sel.focusOffset);
}

/** Place a collapsed caret at a text-model offset (clamped). */
export function setCaret(root: HTMLElement, offset: number): void {
  const sel = root.ownerDocument.getSelection();
  if (!sel) return;
  const ps = paragraphs(root);
  if (ps.length === 0) return;
  let remaining = Math.max(0, offset);
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    const len = paragraphText(p).length;
    if (remaining <= len || i === ps.length - 1) {
      const text = p.firstChild && p.firstChild.nodeType === Node.TEXT_NODE ? (p.firstChild as Text) : null;
      const r = document.createRange();
      if (text) r.setStart(text, Math.min(remaining, text.length));
      else r.setStart(p, 0);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      return;
    }
    remaining -= len + 1;
  }
}

export function caretToEnd(root: HTMLElement): void {
  setCaret(root, Number.MAX_SAFE_INTEGER);
}

/** True when the selection is collapsed at the very end of the text. */
export function caretAtEnd(root: HTMLElement): boolean {
  const sel = root.ownerDocument.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;
  const off = caretOffset(root);
  return off !== null && off === readText(root).length;
}

/** Re-render into canonical shape if the browser left anything else, keeping the caret. */
export function normalize(root: HTMLElement): void {
  if (isCanonical(root)) return;
  const caret = caretOffset(root); // null when the selection is elsewhere
  renderText(root, readText(root));
  if (caret !== null) setCaret(root, caret);
}

/** A DOM Range over text-model offsets [start, end) in a canonical editor, or null. */
export function rangeFor(root: HTMLElement, start: number, end: number): Range | null {
  const point = (offset: number): [Node, number] | null => {
    let remaining = offset;
    for (const p of paragraphs(root)) {
      const len = paragraphText(p).length;
      if (remaining <= len) {
        const t = p.firstChild;
        return t && t.nodeType === Node.TEXT_NODE ? [t, remaining] : [p, 0];
      }
      remaining -= len + 1;
    }
    return null;
  };
  const a = point(start);
  const b = point(end);
  if (!a || !b) return null;
  const r = document.createRange();
  r.setStart(a[0], a[1]);
  r.setEnd(b[0], b[1]);
  return r;
}

/** Viewport rectangle of the caret, or null if there is no caret in `root`. */
export function caretRect(root: HTMLElement): DOMRect | null {
  const sel = root.ownerDocument.getSelection();
  if (!sel || sel.rangeCount === 0 || !root.contains(sel.focusNode)) return null;
  const r = sel.getRangeAt(0).cloneRange();
  r.collapse(false);
  const rects = r.getClientRects();
  if (rects.length > 0 && rects[rects.length - 1].height > 0) return rects[rects.length - 1];
  // Empty paragraph (caret before a <br>): use the paragraph's box.
  let n: Node | null = sel.focusNode;
  while (n && n !== root && !(n instanceof HTMLElement && n.parentElement === root)) n = n.parentNode;
  const el = n instanceof HTMLElement ? n : root;
  return el.getBoundingClientRect();
}

// ---------- Plain-text-only editing ----------

/** Insert plain text at the caret through the browser's editing pipeline (keeps undo working). */
export function insertPlainText(text: string): void {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  lines.forEach((line, i) => {
    if (i > 0) document.execCommand("insertParagraph");
    if (line) document.execCommand("insertText", false, line);
  });
}

/**
 * Make a contenteditable behave like a plain-text editor with paragraphs:
 * no formatting, Shift+Enter makes a new paragraph, paste and drop insert
 * plain text, and the DOM stays canonical. Returns a cleanup function.
 */
export function plainTextBehaviour(root: HTMLElement): () => void {
  let composing = false;
  const handlers: Array<[EventTarget, string, EventListener]> = [
    [
      root,
      "beforeinput",
      ((e: InputEvent) => {
        if (e.defaultPrevented) return;
        if (e.inputType.startsWith("format")) e.preventDefault();
        else if (e.inputType === "insertLineBreak") {
          e.preventDefault();
          document.execCommand("insertParagraph");
        }
      }) as EventListener,
    ],
    [
      root,
      "paste",
      ((e: ClipboardEvent) => {
        if (e.defaultPrevented) return;
        e.preventDefault();
        insertPlainText(e.clipboardData?.getData("text/plain") ?? "");
      }) as EventListener,
    ],
    [
      root,
      "drop",
      ((e: DragEvent) => {
        // Dropped content could carry formatting; keep it simple and plain.
        if (e.defaultPrevented) return;
        e.preventDefault();
      }) as EventListener,
    ],
    [root, "compositionstart", () => (composing = true)],
    [root, "compositionend", () => (composing = false)],
    [
      root,
      "input",
      () => {
        if (!composing) normalize(root);
      },
    ],
  ];
  handlers.forEach(([t, type, fn]) => t.addEventListener(type, fn));
  return () => handlers.forEach(([t, type, fn]) => t.removeEventListener(type, fn));
}

/** Paragraph separator for Enter: <div>, to match the canonical shape. */
export function initEditing(): void {
  try {
    document.execCommand("defaultParagraphSeparator", false, "div");
  } catch {
    /* unsupported: the input normaliser handles other shapes */
  }
}

// ---------- Typewriter scrolling ----------

/**
 * Keep the line being typed at a steady height on screen. Call `before()`
 * from beforeinput and `after()` from input. If the caret moved down (a line
 * wrapped or a paragraph started) and is past `threshold` (a fraction of
 * the visible height), scroll by the amount it moved so it stays put. Nothing
 * scrolls when you click into the text or when the caret stays on its line.
 */
export function typewriter(
  root: HTMLElement,
  scroller: { top(): number; height(): number; scrollBy(dy: number): void },
  threshold = 0.6,
) {
  let beforeY: number | null = null;
  return {
    before(): void {
      const r = caretRect(root);
      beforeY = r ? r.bottom : null;
    },
    after(): void {
      const r = caretRect(root);
      if (!r) return;
      const limit = scroller.top() + scroller.height() * threshold;
      if (r.bottom <= limit) return;
      const moved = beforeY === null ? 0 : r.bottom - beforeY;
      // Moved down: shift by that much. Already below the fold: bring it back to the limit.
      const overflow = r.bottom - (scroller.top() + scroller.height());
      const dy = overflow > 0 ? r.bottom - limit : Math.max(0, moved);
      if (dy > 0) scroller.scrollBy(dy);
      beforeY = null;
    },
  };
}
