/**
 * The writing surface: a textarea, plus the visual danger state. Hardcore
 * guards and hide-text mode attach here.
 */
import { HardcoreGuard } from "./hardcore";
import { visibleTail } from "./text";

export class Editor {
  readonly guard: HardcoreGuard;
  private hideText = false;

  constructor(
    readonly el: HTMLTextAreaElement,
    private readonly screen: HTMLElement,
    private readonly tail: HTMLElement,
  ) {
    this.guard = new HardcoreGuard(el);
  }

  /** Hide-text mode: show only the current line; the full text stays in the textarea. */
  setHideText(on: boolean): void {
    this.hideText = on;
    this.screen.classList.toggle("hide-text", on);
    this.tail.hidden = !on;
    this.renderTail();
  }

  renderTail(): void {
    if (!this.hideText) return;
    const tail = visibleTail(this.el.value);
    this.tail.textContent = tail;
    this.tail.classList.toggle("empty", this.el.value.length === 0);
  }

  /** Turn forward-only rules on or off. */
  setHardcore(on: boolean): void {
    if (on) {
      this.guard.reset(this.el.value);
      this.guard.attach();
    } else {
      this.guard.detach();
    }
  }

  get value(): string {
    return this.el.value;
  }

  reset(): void {
    this.el.value = "";
    this.guard.reset("");
    this.setDanger(0);
    this.renderTail();
  }

  focus(): void {
    this.el.focus({ preventScroll: true });
    this.caretToEnd();
  }

  caretToEnd(): void {
    const end = this.el.value.length;
    if (this.el.selectionStart !== end || this.el.selectionEnd !== end) {
      this.el.setSelectionRange(end, end);
    }
  }

  scrollToEnd(): void {
    this.el.scrollTop = this.el.scrollHeight;
  }

  /** 0 = normal, 1 = about to be deleted. Dropping to 0 is instant. */
  setDanger(level: number): void {
    const warn = level > 0;
    this.screen.classList.toggle("warning", warn);
    this.screen.style.setProperty("--danger", warn ? level.toFixed(3) : "0");
  }
}
