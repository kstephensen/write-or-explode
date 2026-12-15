import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { expectText } from "./helpers";

const DRAFT = "Teh cat saw teh dog.\nA brwon fox jumpd over it.";

/** Open the app on the Done screen with a finished draft (real clock: the dictionary loads on a timer). */
async function openWithDraft(page: Page, text = DRAFT): Promise<void> {
  await page.addInitScript((t) => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.clear();
      localStorage.setItem(
        "woe.completedDraft",
        JSON.stringify({ text: t, title: "", completedAt: "2026-12-14T10:00:00.000Z", elapsedMs: 60_000 }),
      );
      sessionStorage.setItem("seeded", "1");
    }
  }, text);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
}

const typosButton = (page: Page) => page.locator("#btn-typos");
const count = (page: Page) => page.locator("#review-count");
const sentence = (page: Page) => page.locator("#review-card .review-sentence");

test("walks through each typo from the keyboard and applies the fixes", async ({ page }) => {
  await openWithDraft(page);
  await expect(typosButton(page)).toHaveText(/Fix typos · 3/);

  await page.keyboard.press("Alt+KeyS");
  await expect(page.locator("#review")).toBeVisible();
  await expect(count(page)).toHaveText("1 of 3");
  await expect(sentence(page)).toHaveText("Teh cat saw teh dog.");
  await expect(page.locator("#review-repeat")).toContainText("Appears 2×");
  await expect(page.locator(".choice").first()).toContainText("The");

  // Enter accepts the top suggestion; ← undoes it.
  await page.keyboard.press("Enter");
  await expect(count(page)).toHaveText("2 of 3");
  await expect(sentence(page)).toHaveText("A brwon fox jumpd over it.");
  await page.keyboard.press("ArrowLeft");
  await expect(count(page)).toHaveText("1 of 3");
  await page.keyboard.press("Enter");

  // A number picks that suggestion.
  await expect(page.locator(".choice").first()).toContainText("brown");
  await page.keyboard.press("1");

  // E types a fix of your own.
  await expect(count(page)).toHaveText("3 of 3");
  await page.keyboard.press("e");
  await expect(page.locator("#review-input")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("jumped");
  await page.keyboard.press("Enter");

  // The last decision goes straight back to the draft, with a summary.
  await expect(page.locator("#review")).toBeHidden();
  await expect(page.locator("#export-msg")).toHaveText("3 fixed.");

  const fixed = "The cat saw the dog.\nA brown fox jumped over it.";
  await expectText(page.locator("#final"), fixed);
  await expect(typosButton(page)).toHaveText(/No typos/);
  await expect(typosButton(page)).toBeDisabled();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("woe.completedDraft")!).text);
  expect(saved).toBe(fixed);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download .md" }).click();
  expect(await readFile(await (await download).path(), "utf8")).toContain("A brown fox jumped over it.");
});

test("Esc keeps the fixes made so far; Space keeps a word", async ({ page }) => {
  await openWithDraft(page);
  await expect(typosButton(page)).toHaveText(/Fix typos · 3/);
  await typosButton(page).click();
  await page.keyboard.press("Enter"); // teh -> the
  await page.keyboard.press(" "); // keep brwon
  await expect(count(page)).toHaveText("3 of 3");
  await page.keyboard.press("Escape");
  await expect(page.locator("#review")).toBeHidden();
  await expect(page.locator("#export-msg")).toHaveText("1 fixed · 1 kept.");
  await expectText(page.locator("#final"), "The cat saw the dog.\nA brwon fox jumpd over it.");
  await expect(typosButton(page)).toHaveText(/Fix typos · 2/);
});

test("adding a word to the dictionary lasts across reloads, and Back removes it", async ({ page }) => {
  await openWithDraft(page, "Zorblax met teh crew.");
  await expect(typosButton(page)).toHaveText(/Fix typos · 2/);
  await page.keyboard.press("Alt+KeyS");
  await expect(sentence(page)).toContainText("Zorblax");
  await page.keyboard.press("a");
  await expect(count(page)).toHaveText("2 of 2");
  expect(await page.evaluate(() => localStorage.getItem("woe.dictionary"))).toBe('["Zorblax"]');

  await page.keyboard.press("ArrowLeft");
  expect(await page.evaluate(() => localStorage.getItem("woe.dictionary"))).toBe("[]");
  await page.keyboard.press("a");
  await page.keyboard.press("Escape");
  await expect(typosButton(page)).toHaveText(/Fix typos · 1/);

  await page.reload();
  await expect(typosButton(page)).toHaveText(/Fix typos · 1/);
});

test("a clean draft says there's nothing to fix, and edits update the count", async ({ page }) => {
  await openWithDraft(page, "The cat sat on the mat.");
  await expect(typosButton(page)).toHaveText(/No typos/);
  await expect(typosButton(page)).toBeDisabled();

  await page.locator("#final").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Teh end.");
  await expect(typosButton(page)).toHaveText(/Fix typos · 1/);
});

test("D deletes a stray word everywhere it appears", async ({ page }) => {
  await openWithDraft(page, "I went to the shop. Asdf then home asdf.");
  await expect(typosButton(page)).toHaveText(/Fix typos · 1/);
  await page.keyboard.press("Alt+KeyS");
  await expect(sentence(page)).toContainText("Asdf");
  await page.keyboard.press("d");
  await expect(page.locator("#review")).toBeHidden();
  await expectText(page.locator("#final"), "I went to the shop. Then home.");
  await expect(page.locator("#export-msg")).toHaveText("1 deleted.");
  await expect(typosButton(page)).toHaveText(/No typos/);
});

test("fixes a space typed in the wrong place", async ({ page }) => {
  await openWithDraft(page, "That's kindo f crazy that you think that yo!");
  await expect(typosButton(page)).toHaveText(/Fix typos · 1/);
  await page.keyboard.press("Alt+KeyS");
  await expect(page.locator("#review-card mark")).toHaveText("kindo f");
  await expect(page.locator(".choice").first()).toContainText("kind of");
  await expect(page.locator('[data-action="add"]')).toBeHidden();
  await page.keyboard.press("Enter");
  await expectText(page.locator("#final"), "That's kind of crazy that you think that yo!");
});
