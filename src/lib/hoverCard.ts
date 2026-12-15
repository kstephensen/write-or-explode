/**
 * Show `card` while the mouse is over `wrap` or focus is in it. It stays a
 * moment after the mouse leaves, so it can be reached, and Esc closes it.
 */
export function hoverCard(wrap: HTMLElement, card: HTMLElement): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hovering = false;
  const show = () => {
    clearTimeout(timer);
    card.hidden = false;
  };
  const hide = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!hovering && !wrap.contains(document.activeElement)) card.hidden = true;
    }, delay);
  };
  wrap.addEventListener("mouseenter", () => {
    hovering = true;
    show();
  });
  wrap.addEventListener("mouseleave", () => {
    hovering = false;
    hide(250);
  });
  wrap.addEventListener("focusin", show);
  wrap.addEventListener("focusout", () => hide(0));
  wrap.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !card.hidden) {
      e.stopPropagation();
      card.hidden = true;
    }
  });
}
