/**
 * Show `card` while the mouse is over `wrap` or focus is in it. It stays a
 * moment after the mouse leaves, so it can be reached, and Esc closes it.
 * Only one card is open at a time: opening one closes the last straight away.
 */

/** The card that's open now, if any. */
let openCard: { close(): void } | null = null;

export interface HoverCardOptions {
  /** Whether the card has anything to show right now (default: always). */
  canShow?: () => boolean;
  /** Called when the card closes. */
  onClose?: () => void;
}

export interface HoverCard {
  /** The card's content changed: show it if it's wanted and has something to show, hide it if it has nothing. */
  refresh(): void;
}

export function hoverCard(wrap: HTMLElement, card: HTMLElement, opts: HoverCardOptions = {}): HoverCard {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hovering = false;
  const canShow = () => opts.canShow?.() ?? true;
  const wanted = () => hovering || wrap.contains(document.activeElement);

  const self = {
    close() {
      clearTimeout(timer);
      if (openCard === self) openCard = null;
      if (card.hidden) return;
      card.hidden = true;
      opts.onClose?.();
    },
  };
  const show = () => {
    clearTimeout(timer);
    if (!canShow()) return;
    if (openCard !== self) openCard?.close();
    openCard = self;
    card.hidden = false;
  };
  const hide = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!wanted()) self.close();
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
      self.close();
    }
  });

  return {
    refresh() {
      if (!canShow()) self.close();
      else if (wanted()) show();
    },
  };
}
