/**
 * The Fix typos overlay: one misspelling at a time, keyboard first.
 *
 *   Enter / 1–3   accept a suggestion      ↑ ↓ Tab   move the selection
 *   E             type your own fix        Space →   keep as is
 *   D             delete the word          A         add to my dictionary
 *   ← ⌫           back (undo)              Esc       close, keeping the fixes so far
 *
 * After the last word it closes by itself.
 */
import type { Checker, Typo } from "../spell/checker";
import { matchCase } from "../spell/rank";
import { sentenceAround } from "../spell/tokens";
import { addPersonalWord, removePersonalWord } from "../storage";
import {
  applyDecisions,
  back,
  currentIndex,
  currentItem,
  decide,
  isDone,
  startReview,
  tally,
  type Decision,
  type ReviewState,
  type Tally,
} from "./model";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

export class ReviewView {
  private readonly root = $("#review");
  private readonly card = $("#review-card");
  private readonly choices = $("#review-choices");
  private readonly custom = $<HTMLFormElement>("#review-custom");
  private readonly input = $<HTMLInputElement>("#review-input");

  private text = "";
  private state: ReviewState = startReview([]);
  private suggestions: string[] = [];
  private selected = 0;
  private editing = false;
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
        if (undone.kind === "add") {
          const word = state.items[currentIndex(state)].word;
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
    this.editing = true;
    this.custom.hidden = false;
    this.input.value = word;
    this.input.focus();
    this.input.select();
  }

  private stopEditing(): void {
    if (!this.editing) return;
    this.editing = false;
    this.custom.hidden = true;
    this.root.focus({ preventScroll: true });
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
      return; // typing in the fix field; Enter submits the form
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
    const first = item.occurrences[0];
    const ctx = sentenceAround(this.text, first.start, first.end);
    const mark = document.createElement("mark");
    mark.textContent = ctx.word;
    $("#review-heading").replaceChildren(ctx.before, mark, ctx.after);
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

  private renderChoices(): void {
    const item = currentItem(this.state);
    if (!this.suggestions.length) {
      const p = document.createElement("p");
      p.className = "review-none";
      p.textContent = "No suggestions. Press E to type a fix, or Space to keep it.";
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
