/**
 * The writing surface: a contenteditable with one <div> per paragraph, plus
 * the danger fade, hide-text view and typewriter scrolling. The hardcore
 * guard attaches here.
 */
import { HardcoreGuard, type Editable } from "./hardcore";
import { caretAtEnd, caretToEnd, plainTextBehaviour, readText, renderText, typewriter } from "../lib/richtext";
import { visibleTail } from "../lib/text";

/** Editable adapter for a paragraph contenteditable. */
export function richEditable(el: HTMLElement): Editable {
  return {
    el,
    read: () => readText(el),
    write: (t) => {
      renderText(el, t);
      caretToEnd(el);
    },
    caretToEnd: () => caretToEnd(el),
    caretAtEnd: () => caretAtEnd(el),
  };
}

export class Editor {
  readonly guard: HardcoreGuard;
  private hideText = false;
  private readonly scroll;

  constructor(
    readonly el: HTMLElement,
    private readonly screen: HTMLElement,
    private readonly tail: HTMLElement,
  ) {
    this.guard = new HardcoreGuard(richEditable(el));
    plainTextBehaviour(el);
    this.scroll = typewriter(el, {
      top: () => el.getBoundingClientRect().top,
      height: () => el.clientHeight,
      scrollBy: (dy) => {
        el.scrollTop += dy;
      },
    });
    el.addEventListener("beforeinput", () => this.scroll.before());
    renderText(el, "");
  }

  /** Hide-text mode: show only the current line; the full text stays in the editor. */
  setHideText(on: boolean): void {
    this.hideText = on;
    this.screen.classList.toggle("hide-text", on);
    this.tail.hidden = !on;
    this.renderTail();
  }

  renderTail(): void {
    if (!this.hideText) return;
    const value = this.value;
    this.tail.textContent = visibleTail(value);
    this.tail.classList.toggle("empty", value.length === 0);
  }

  /** Turn forward-only rules on or off. */
  setHardcore(on: boolean): void {
    if (on) {
      this.guard.reset(this.value);
      this.guard.attach();
    } else {
      this.guard.detach();
    }
  }

  get value(): string {
    return readText(this.el);
  }

  /** Call after each input: placeholder state and typewriter scrolling. */
  afterInput(value: string): void {
    this.el.classList.toggle("empty", value.length === 0);
    this.scroll.after();
    this.renderTail();
  }

  reset(): void {
    renderText(this.el, "");
    this.el.scrollTop = 0;
    this.el.classList.add("empty");
    this.guard.reset("");
    this.setDanger(0);
    this.renderTail();
  }

  focus(): void {
    this.el.focus({ preventScroll: true });
    caretToEnd(this.el);
  }

  /** 0 = normal, 1 = about to be deleted. Dropping to 0 is instant. */
  setDanger(level: number): void {
    const warn = level > 0;
    this.screen.classList.toggle("warning", warn);
    this.screen.style.setProperty("--danger", warn ? level.toFixed(3) : "0");
  }
}
