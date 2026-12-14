import type { Page } from "@playwright/test";

export interface SetupOptions {
  goalType?: "minutes" | "words";
  amount?: number;
  grace?: number;
  hardcore?: boolean;
  hideText?: boolean;
  title?: string;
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
      localStorage.setItem("forward.settings", JSON.stringify(s));
      sessionStorage.setItem("seeded", "1");
    }
  }, settings);
  await page.goto("/" + query);
}

export async function start(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.locator("#editor").waitFor();
}

export const editor = (page: Page) => page.locator("#editor");

export function words(n: number): string {
  return Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
}
