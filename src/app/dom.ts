/** DOM helpers shared by the screens. */

export type ScreenName = "writing" | "complete";

/** The element for `sel`. The page always has it (index.html), so this never returns null. */
export const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

/** Show one screen and hide the rest. */
export function show(name: ScreenName): void {
  document.querySelectorAll<HTMLElement>(".screen").forEach((el) => {
    el.hidden = el.dataset.screen !== name;
  });
  // The account sits in the bottom-right corner of whichever screen is showing. It's one element,
  // moved between the screens' slots, so its state (an open menu, who's signed in) carries over.
  const slot = document.querySelector(`.screen[data-screen="${name}"] [data-account-slot]`);
  const account = document.getElementById("account");
  if (slot && account && account.parentElement !== slot) slot.append(account);
}

/** True when the reader has asked for less motion. */
export const prefersReducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Where the draft sat on screen as writing ended, so the Done screen can put it in the same place.
 * Viewport px: the top of the draft's first line, and the top of the line the caret was on.
 */
export interface DraftAnchor {
  firstLineTop: number;
  caretTop: number | null;
}
