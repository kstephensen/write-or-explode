import type { PrefsWire } from "../shared/prefs";
import { ADA, stub } from "./api";
import { open } from "./helpers";
import { expect, test } from "./test";

// Settings sync against a stubbed /api (e2e/api.ts): no real Worker, no Google.

const SIGNED_IN = { status: 200, body: { user: ADA } };

const ACCOUNT_PREFS: PrefsWire = {
  goalType: "minutes",
  minutes: 30,
  words: 500,
  graceSeconds: 10,
  hardcore: true,
  hideText: false,
  downloadFormat: "md",
  driveFolder: null,
};

test("signed in, the setup bar shows the account's settings, and keeps this device's prompt", async ({ page }) => {
  const api = stub({ me: SIGNED_IN, prefs: { prefs: ACCOUNT_PREFS } });
  await open(page, { goalType: "words", amount: 250, grace: 3, title: "Write about rain", beforeLoad: api.setup });

  await expect(page.getByRole("radio", { name: "minutes", exact: true })).toBeChecked();
  await expect(page.getByRole("radio", { name: "30", exact: true })).toBeChecked();
  await expect(page.getByRole("radio", { name: "10s", exact: true })).toBeChecked();
  await expect(page.locator("#title")).toHaveValue("Write about rain");
  expect(api.prefsPuts()).toEqual([]);
});

test("a change is saved to the account as soon as it's made", async ({ page }) => {
  const api = stub({ me: SIGNED_IN, prefs: { prefs: ACCOUNT_PREFS } });
  await open(page, { beforeLoad: api.setup });
  await expect(page.getByRole("radio", { name: "30", exact: true })).toBeChecked();

  await page.getByRole("radio", { name: "15", exact: true }).click();
  await expect.poll(() => api.prefs.prefs?.minutes).toBe(15);
  expect(api.prefsPuts().at(-1)).toEqual({ prefs: { ...ACCOUNT_PREFS, minutes: 15 } });
});

test("signed in to an account with no settings yet, this device's are saved to it", async ({ page }) => {
  const api = stub({ me: SIGNED_IN, prefs: { prefs: null } });
  await open(page, { goalType: "words", amount: 250, grace: 3, title: "Not synced", beforeLoad: api.setup });

  await expect.poll(() => api.prefs.prefs).toMatchObject({ goalType: "words", words: 250, graceSeconds: 3 });
  expect(JSON.stringify(api.prefsPuts())).not.toContain("Not synced");
  await expect(page.getByRole("radio", { name: "250", exact: true })).toBeChecked();
});

test("the account's dictionary words aren't typos, and a word added is saved to it", async ({ page }) => {
  const api = stub({ me: SIGNED_IN, prefs: { prefs: ACCOUNT_PREFS, words: ["Zorblax"] } });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.clear();
      localStorage.setItem(
        "woe.completedDraft",
        JSON.stringify({ text: "Zorblax met Quuxly.", title: "", completedAt: "2026-12-14T10:00:00.000Z", elapsedMs: 60_000 }),
      );
      sessionStorage.setItem("seeded", "1");
    }
  });
  await api.setup(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
  await expect(page.locator("#n-review")).toHaveText("1");
  expect(await page.evaluate(() => localStorage.getItem("woe.dictionary"))).toBe('["Zorblax"]');

  await page.keyboard.press("Alt+KeyS");
  await expect(page.locator("#review-card .review-sentence")).toContainText("Quuxly");
  await page.keyboard.press("a");
  await expect.poll(() => [...api.prefs.words]).toEqual(["Zorblax", "Quuxly"]);
  expect(api.prefsPuts()).toEqual([{ words: { add: ["Quuxly"], remove: [] } }]);
});
