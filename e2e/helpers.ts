import { expect, type Locator, type Page } from "@playwright/test";

export interface SetupOptions {
  goalType?: "minutes" | "words";
  amount?: number;
  grace?: number;
  hardcore?: boolean;
  hideText?: boolean;
  title?: string;
  /** Runs before the page loads, e.g. to stub /api or Google. Its routes win over the default /api 404. */
  beforeLoad?: (page: Page) => Promise<void>;
}

/** Fresh app with a controllable clock and saved settings. */
export async function open(page: Page, opts: SetupOptions = {}, query = ""): Promise<void> {
  await page.clock.install();
  const settings = {
    goalType: opts.goalType ?? "words",
    minutes: opts.goalType === "minutes" ? (opts.amount ?? 1) : 15,
    words: opts.goalType !== "minutes" ? (opts.amount ?? 50) : 500,
    graceSeconds: opts.grace ?? 5,
    hardcore: opts.hardcore ?? true,
    hideText: opts.hideText ?? false,
    title: opts.title ?? "",
  };
  await page.addInitScript((s) => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.clear();
      localStorage.setItem("woe.settings", JSON.stringify(s));
      sessionStorage.setItem("seeded", "1");
    }
  }, settings);
  // No API in these tests unless a test stubs it: the dev server never proxies to a real Worker.
  await page.route("**/api/**", (route) => route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" }));
  await opts.beforeLoad?.(page);
  await page.goto("/" + query);
}

/** The home page is the writing page: the session is ready, and the first keystroke starts it. */
export async function start(page: Page): Promise<void> {
  await expectHome(page);
  await page.locator("#editor").focus();
}

/** On the home page: an empty draft waiting for its first keystroke, with the settings around it. */
export async function expectHome(page: Page): Promise<void> {
  await expect(page.locator("#screen-writing")).toBeVisible();
  await expect(page.locator("#screen-writing")).toHaveAttribute("data-phase", "ready");
}

export const editor = (page: Page) => page.locator("#editor");

/** A command in the Done screen's bar: copy, download (Export), format-md/-txt, new, autofix, review, discard… */
export const cmd = (page: Page, name: string) => page.locator(`[data-cmd="${name}"]`);

export function words(n: number): string {
  return Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
}

/**
 * Plain text of a paragraph editor (one <div> per paragraph, "\n" between).
 * Mirrors src/richtext.ts readText for the canonical DOM.
 */
export function textOf(locator: Locator): Promise<string> {
  return locator.evaluate((root) => {
    const paras = Array.from(root.childNodes).map((n) =>
      n.nodeName === "DIV" ? (n.textContent ?? "") : (n.textContent ?? ""),
    );
    return paras.length === 1 && paras[0] === "" ? "" : paras.join("\n");
  });
}

export async function expectText(locator: Locator, expected: string | RegExp): Promise<void> {
  if (typeof expected === "string") await expect.poll(() => textOf(locator)).toBe(expected);
  else await expect.poll(() => textOf(locator)).toMatch(expected);
}

/** Put the caret at the very end of an editor. */
export async function caretToEndOf(locator: Locator): Promise<void> {
  await locator.evaluate((root) => {
    (root as HTMLElement).focus();
    const r = document.createRange();
    r.selectNodeContents(root);
    r.collapse(false);
    const sel = getSelection()!;
    sel.removeAllRanges();
    sel.addRange(r);
  });
}
