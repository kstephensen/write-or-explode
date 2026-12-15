/**
 * The Fix typos overlay: one misspelling at a time, keyboard first.
 *
 *   Enter / 1–3   accept a suggestion      ↑ ↓ Tab   move the selection
 *   E             type your own fix        Space →   keep as is
 *   D             delete the word          A         add to my dictionary
 *   ← ⌫           back (undo)              Esc       close, keeping the fixes so far
 *
 * Clicking the sentence edits it by hand (Enter saves, Esc cancels). Any other
 * misspelling inside that sentence counts as settled and is skipped.
 *
 * After the last word it closes by itself.
 */
import type { Checker, Typo } from "../spell/checker";
import { matchCase } from "../spell/rank";
import { sentenceAround, sentenceBounds } from "../spell/tokens";
import { addPersonalWord, removePersonalWord } from "../spell/dictionary";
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
  tally,
  type Decision,
  type ReviewState,
  type Rewrite,
  type Tally,
} from "./model";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

export class ReviewView {
  private readonly root = $("#review");
  private readonly card = $("#review-card");
  private readonly choices = $("#review-choices");
  private readonly custom = $<HTMLFormElement>("#review-custom");
  private readonly input = $<HTMLInputElement>("#review-input");
  private readonly heading = $("#review-heading");
  private readonly sentenceHint = $("#review-sentence-hint");

  private text = "";
  private state: ReviewState = startReview([]);
  private suggestions: string[] = [];
  private selected = 0;
  /** What is being typed into: the word field, the sentence itself, or nothing. */
  private editing: "word" | "sentence" | false = false;
  /** The stretch of text the sentence editor is changing. */
  private span: Rewrite | null = null;
  private restoreFocus: HTMLElement | null = null;

  constructor(
    private readonly checker: () => Checker,
    private readonly onClose: (text: string, tally: Tally) => void,
    private readonly background: HTMLElement,
  ) {
    document.addEventListener("keydown", (e) => this.onKey(e), true);
    $("#review-close").addEventListener("click", () => this.close());
    this.root.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-action], [data-choice]");
      if (!btn) return;
      if (btn.dataset.choice !== undefined) this.accept(Number(btn.dataset.choice));
      else this.act(btn.dataset.action!);
    });
    this.custom.addEventListener("submit", (e) => {
      e.preventDefault();
      this.commit({ kind: "fix", replacement: this.input.value.trim() });
    });
    this.heading.addEventListener("click", (e) => {
      if (this.editing !== "sentence") this.startSentenceEdit(e);
    });
    this.heading.addEventListener("keydown", (e) => {
      if (this.editing !== "sentence" || e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      this.saveSentence();
    });
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(text: string, items: Typo[]): void {
    this.text = text;
    this.state = startReview(items);
    this.restoreFocus = document.activeElement as HTMLElement | null;
    this.root.hidden = false;
    this.background.inert = true;
    document.body.classList.add("reviewing");
    this.render("none");
  }

  close(): void {
    if (!this.isOpen) return;
    this.stopEditing();
    this.root.hidden = true;
    this.background.inert = false;
    document.body.classList.remove("reviewing");
    this.restoreFocus?.focus({ preventScroll: true });
    this.onClose(applyDecisions(this.text, this.state), tally(this.state));
  }

  // ---------- actions ----------

  private act(action: string): void {
    const item = currentItem(this.state);
    switch (action) {
      case "edit":
        if (item) this.startEditing(item.word);
        break;
      case "keep":
        this.commit({ kind: "keep" });
        break;
      case "delete":
        this.commit({ kind: "delete" });
        break;
      case "add":
        if (item && !item.word.includes(" ")) {
          addPersonalWord(item.word);
          this.checker().add(item.word);
          this.commit({ kind: "add" });
        }
        break;
      case "back": {
        const { state, undone } = back(this.state);
        if (!undone) return;
        if ("item" in undone && undone.decision.kind === "add") {
          const word = state.items[undone.item].word;
          removePersonalWord(word);
          this.checker().remove(word);
        }
        this.state = state;
        this.stopEditing();
        this.render("back");
        break;
      }
    }
  }

  private accept(i: number): void {
    const s = this.suggestions[i];
    if (s !== undefined) this.commit({ kind: "fix", replacement: s });
  }

  private commit(d: Decision): void {
    if (!this.isOpen || isDone(this.state)) return;
    this.state = decide(this.state, d);
    this.stopEditing();
    this.render("forward");
  }

  private startEditing(word: string): void {
    this.stopEditing();
    this.editing = "word";
    this.custom.hidden = false;
    this.input.value = word;
    this.input.focus();
    this.input.select();
  }

  private stopEditing(): void {
    if (!this.editing) return;
    const was = this.editing;
    this.editing = false;
    this.custom.hidden = true;
    if (was === "sentence") {
      this.span = null;
      this.heading.removeAttribute("contenteditable");
      this.heading.classList.remove("editing");
      this.sentenceHint.hidden = true;
      this.renderSentence();
    }
    this.root.focus({ preventScroll: true });
  }

  /** Turn the sentence into a text field, with the caret where it was clicked. */
  private startSentenceEdit(e: MouseEvent): void {
    const item = currentItem(this.state);
    if (!item || !this.isOpen) return;
    const clicked = offsetAt(this.heading, e.clientX, e.clientY);
    const shown = this.heading.textContent ?? "";
    this.stopEditing();

    const first = item.occurrences[0];
    let { start, end } = sentenceBounds(this.text, first.start, first.end);
    while (start < end && /\s/.test(this.text[start])) start++;
    while (end > start && /\s/.test(this.text[end - 1])) end--;
    this.span = editableSpan(this.text, this.state, start, end);

    this.editing = "sentence";
    this.heading.textContent = this.span.text;
    this.heading.setAttribute("contenteditable", "plaintext-only");
    this.heading.classList.add("editing");
    this.sentenceHint.hidden = false;
    this.heading.focus({ preventScroll: true });
    // The shown sentence may be cut short with "…"; only trust the click offset when it isn't.
    const caret = clicked !== null && shown === this.span.text ? clicked : this.span.text.length;
    placeCaret(this.heading, caret);
  }

  private saveSentence(): void {
    if (this.editing !== "sentence" || !this.span) return;
    const typed = (this.heading.textContent ?? "").replace(/\s*\n\s*/g, " ").trim();
    const before = currentIndex(this.state);
    const span = this.span;
    // An emptied sentence most likely means a slip; treat it as no change.
    if (typed) this.state = rewrite(this.state, span, typed);
    this.stopEditing();
    this.render(currentIndex(this.state) === before ? "none" : "forward");
  }

  // ---------- keys ----------

  private onKey(e: KeyboardEvent): void {
    if (!this.isOpen || e.metaKey || e.ctrlKey || e.altKey) return;
    if (this.editing) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.stopEditing();
      }
      return; // typing in the fix field or the sentence; Enter saves
    }
    // While a button has focus, let Enter/Space click it.
    const onButton = (e.target as HTMLElement).closest?.("button");
    const handled = (): void => {
      e.preventDefault();
      e.stopPropagation();
    };
    switch (e.key) {
      case "Escape":
        handled();
        this.close();
        return;
      case "Enter":
        if (onButton) return;
        handled();
        if (this.suggestions.length) this.accept(this.selected);
        else this.act("edit");
        return;
      case "ArrowLeft":
      case "Backspace":
        handled();
        this.act("back");
        return;
    }
    switch (e.key) {
      case "1":
      case "2":
      case "3":
        handled();
        this.accept(Number(e.key) - 1);
        return;
      case "ArrowDown":
      case "ArrowUp":
      case "Tab": {
        handled();
        const n = this.suggestions.length;
        if (!n) return;
        const step = e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey) ? -1 : 1;
        this.selected = (this.selected + step + n) % n;
        this.renderChoices();
        return;
      }
      case " ":
      case "ArrowRight":
        if (onButton && e.key === " ") return;
        handled();
        this.act("keep");
        return;
      case "e":
      case "E":
        handled();
        this.act("edit");
        return;
      case "a":
      case "A":
        handled();
        this.act("add");
        return;
      case "d":
      case "D":
        handled();
        this.act("delete");
        return;
    }
  }

  // ---------- rendering ----------

  private render(direction: "forward" | "back" | "none"): void {
    // Past the last word: nothing more to ask, so go straight back to the draft.
    if (isDone(this.state)) {
      this.close();
      return;
    }
    const total = this.state.items.length;
    const i = currentIndex(this.state);
    $("#review-fill").style.width = `${(i / total) * 100}%`;
    $("#review-count").textContent = `${i + 1} of ${total}`;

    const item = currentItem(this.state)!;
    this.renderSentence();
    $("#review-step-num").textContent = String(i + 1);
    const n = item.occurrences.length;
    $("#review-repeat").textContent = n > 1 ? `Appears ${n}× — a fix changes all of them.` : "";
    this.suggestions = item.suggestions ?? this.checker().suggest(item.word);
    // Two words with a misplaced space aren't something to add to a dictionary.
    const pair = item.word.includes(" ");
    this.root.querySelector<HTMLElement>('[data-action="add"]')!.hidden = pair;
    this.selected = 0;
    this.renderChoices();
    // Warm the next one so the following step is instant.
    const next = this.state.items[i + 1];
    if (next && !next.suggestions) setTimeout(() => this.checker().suggest(next.word), 0);

    this.card.classList.remove("enter-forward", "enter-back");
    if (direction !== "none") {
      void this.card.offsetWidth; // restart the animation
      this.card.classList.add(direction === "forward" ? "enter-forward" : "enter-back");
    }
    if (!this.editing) this.root.focus({ preventScroll: true });
  }

  /** The current misspelling in its sentence, marked. */
  private renderSentence(): void {
    const item = currentItem(this.state);
    if (!item) return;
    const first = item.occurrences[0];
    const ctx = sentenceAround(this.text, first.start, first.end);
    const mark = document.createElement("mark");
    mark.textContent = ctx.word;
    this.heading.replaceChildren(ctx.before, mark, ctx.after);
  }

  private renderChoices(): void {
    const item = currentItem(this.state);
    if (!this.suggestions.length) {
      const p = document.createElement("p");
      p.className = "review-none";
      p.textContent = "No suggestions. Press E to type a fix, click the sentence to edit it, or Space to keep it.";
      this.choices.replaceChildren(p);
      return;
    }
    this.choices.replaceChildren(
      ...this.suggestions.map((s, i) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "choice" + (i === this.selected ? " selected" : "");
        b.dataset.choice = String(i);
        b.setAttribute("role", "option");
        b.setAttribute("aria-selected", String(i === this.selected));
        const key = document.createElement("kbd");
        key.className = "key";
        key.textContent = String(i + 1);
        const label = document.createElement("span");
        label.textContent = item ? matchCase(item.word, s) : s;
        b.append(key, label);
        if (i === this.selected) {
          const hint = document.createElement("span");
          hint.className = "choice-hint";
          hint.textContent = "Enter ↵";
          b.append(hint);
        }
        return b;
      }),
    );
  }
}

/** The text offset inside `el` under the point (x, y), or null. */
function offsetAt(el: HTMLElement, x: number, y: number): number | null {
  type CaretDoc = Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const doc = document as CaretDoc;
  let node: Node | null = null;
  let offset = 0;
  const pos = doc.caretPositionFromPoint?.(x, y);
  if (pos) {
    node = pos.offsetNode;
    offset = pos.offset;
  } else {
    const r = doc.caretRangeFromPoint?.(x, y);
    if (r) {
      node = r.startContainer;
      offset = r.startOffset;
    }
  }
  if (!node || !el.contains(node)) return null;
  const range = document.createRange();
  range.setStart(el, 0);
  range.setEnd(node, offset);
  return range.toString().length;
}

/** Put the caret `offset` characters into `el`'s text. */
function placeCaret(el: HTMLElement, offset: number): void {
  const text = el.firstChild;
  const range = document.createRange();
  if (text && text.nodeType === Node.TEXT_NODE) range.setStart(text, Math.min(offset, text.textContent!.length));
  else range.setStart(el, el.childNodes.length);
  range.collapse(true);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}
