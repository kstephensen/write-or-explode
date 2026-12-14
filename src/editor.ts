/**
 * The writing surface: a textarea, plus the visual danger state. Hardcore
 * guards and hide-text mode attach here.
 */
export class Editor {
  constructor(
    readonly el: HTMLTextAreaElement,
    private readonly screen: HTMLElement,
  ) {}

  get value(): string {
    return this.el.value;
  }

  reset(): void {
    this.el.value = "";
    this.setDanger(0);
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
