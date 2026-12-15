/** DOM helpers shared by the screens. */

export type ScreenName = "setup" | "writing" | "lost" | "complete";

/** The element for `sel`. The page always has it (index.html), so this never returns null. */
export const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

/** Show one screen and hide the rest. */
export function show(name: ScreenName): void {
  document.querySelectorAll<HTMLElement>(".screen").forEach((el) => {
    el.hidden = el.dataset.screen !== name;
  });
}

/** True when the reader has asked for less motion. */
export const prefersReducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;
