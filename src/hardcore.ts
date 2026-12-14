/**
 * Forward-only input rules. Pure predicates (unit-tested) plus a guard that
 * attaches them to a textarea.
 */

export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

const NAV_OR_DELETE = new Set([
  "Backspace",
  "Delete",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Tab", // would move focus out of the editor
  "Clear",
  "Undo",
  "Redo",
  "Cut",
  "Paste",
]);

/** Cmd/Ctrl + these: undo, redo, cut, select-all, paste. */
const MOD_SHORTCUTS = new Set(["z", "y", "x", "a", "v"]);

/**
 * macOS text fields also honour Emacs-style Ctrl bindings that move the
 * caret or delete (Ctrl+H backspace, Ctrl+K kill line, Ctrl+A/E line
 * start/end, Ctrl+B/F/P/N movement, Ctrl+D delete, Ctrl+T transpose…).
 */
const CTRL_EMACS = new Set(["a", "b", "d", "e", "f", "h", "k", "n", "p", "t", "u", "w", "o"]);

export function shouldBlockKey(e: KeyLike): boolean {
  if (NAV_OR_DELETE.has(e.key)) return true;
  const k = e.key.length === 1 ? e.key.toLowerCase() : "";
  if ((e.metaKey || e.ctrlKey) && MOD_SHORTCUTS.has(k)) return true;
  if (e.ctrlKey && CTRL_EMACS.has(k)) return true;
  return false;
}

const BLOCKED_INPUT_TYPES = new Set([
  "historyUndo",
  "historyRedo",
  "insertFromPaste",
  "insertFromPasteAsQuotation",
  "insertFromDrop",
  "insertFromYank",
  "insertReplacementText", // autocorrect/spellcheck rewriting earlier text
  "insertTranspose",
]);

export function shouldBlockInput(inputType: string): boolean {
  return inputType.startsWith("delete") || BLOCKED_INPUT_TYPES.has(inputType);
}

/** The editing surface the guard protects (a contenteditable or a textarea). */
export interface Editable {
  readonly el: HTMLElement;
  read(): string;
  /** Replace the whole text and leave the caret at the end. */
  write(text: string): void;
  caretToEnd(): void;
  caretAtEnd(): boolean;
}

/** Adapter for a plain <textarea>. */
export function textareaEditable(el: HTMLTextAreaElement): Editable {
  return {
    el,
    read: () => el.value,
    write: (t) => {
      el.value = t;
      el.setSelectionRange(t.length, t.length);
    },
    caretToEnd: () => el.setSelectionRange(el.value.length, el.value.length),
    caretAtEnd: () => el.selectionStart === el.value.length && el.selectionEnd === el.value.length,
  };
}

/**
 * Attaches forward-only rules to an editor. Besides blocking events, it
 * enforces an invariant on every input: the text must still start with the
 * last accepted text. That catches anything the event filters miss (some
 * mobile keyboards send non-cancelable composition edits).
 */
export class HardcoreGuard {
  private accepted = "";
  private composing = false;
  private attached = false;
  private readonly cleanups: Array<() => void> = [];

  constructor(private readonly ed: Editable) {}

  get active(): boolean {
    return this.attached;
  }

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    this.accepted = this.ed.read();
    const el = this.ed.el;
    const block = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };

    this.on(el, "keydown", (e) => {
      if (shouldBlockKey(e as KeyboardEvent)) block(e);
    });
    this.on(el, "beforeinput", (e) => {
      const ie = e as InputEvent;
      if (shouldBlockInput(ie.inputType) || ie.inputType.startsWith("format")) block(e);
      else this.pinCaret();
    });
    for (const type of ["paste", "cut", "drop", "dragstart", "dragover", "contextmenu"]) {
      this.on(el, type, block);
    }
    // Clicking or tapping must not move the caret.
    this.on(el, "mousedown", (e) => {
      block(e);
      el.focus({ preventScroll: true });
      this.pinCaret();
    });
    for (const type of ["mouseup", "touchend", "focus", "select", "keyup"]) {
      this.on(el, type, () => this.pinCaret());
    }
    this.on(document, "selectionchange", () => {
      if (document.activeElement === el) this.pinCaret();
    });
    this.on(el, "compositionstart", () => {
      this.composing = true;
    });
    this.on(el, "compositionend", () => {
      this.composing = false;
      this.enforce();
    });
  }

  detach(): void {
    this.cleanups.splice(0).forEach((fn) => fn());
    this.attached = false;
    this.composing = false;
  }

  /**
   * Call on every input event before reading the value. Reverts any change
   * that removed or rewrote accepted text. Returns false if it reverted.
   */
  enforce(): boolean {
    if (!this.attached) return true;
    const value = this.ed.read();
    if (value.startsWith(this.accepted)) {
      // While an IME is composing, the in-progress word may still change.
      if (!this.composing) this.accepted = value;
      return true;
    }
    this.ed.write(this.accepted);
    return false;
  }

  /** Reset the accepted text (e.g. when a session restarts). */
  reset(value = ""): void {
    this.accepted = value;
  }

  private pinCaret(): void {
    if (this.composing) return;
    if (!this.ed.caretAtEnd()) this.ed.caretToEnd();
  }

  private on(target: EventTarget, type: string, fn: (e: Event) => void): void {
    target.addEventListener(type, fn, { capture: true });
    this.cleanups.push(() => target.removeEventListener(type, fn, { capture: true }));
  }
}
