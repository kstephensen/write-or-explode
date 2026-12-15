import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { caretToEndOf, editor, expectText, open, start, words } from "./helpers";

const DRAFT = words(50);

async function winWordsGoal(page: import("@playwright/test").Page, title = "") {
  await open(page, { goalType: "words", amount: 50, grace: 15, hardcore: true, title });
  await start(page);
  await editor(page).pressSequentially(DRAFT);
  await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
}

test("reaching a words goal stops the timer and unlocks editing", async ({ page }) => {
  await winWordsGoal(page);
  const final = page.locator("#final");
  await expectText(final, DRAFT);
  await expect(page.locator("#complete-summary")).toContainText("50 words");
  // Timer stopped: idling well past the grace period loses nothing.
  await page.clock.runFor(60_000);
  await expect(final).toBeVisible();
  // Editing is unlocked: backspace and arrows work.
  await final.press("Backspace");
  await final.press("ArrowLeft");
  await final.press("X");
  await expectText(final, DRAFT.slice(0, -2) + "X" + DRAFT.slice(-2, -1));
});

test("reaching a minutes goal completes the session", async ({ page }) => {
  await open(page, { goalType: "minutes", amount: 1, grace: 15 });
  await start(page);
  for (let i = 0; i < 7; i++) {
    await editor(page).pressSequentially("word ");
    await page.clock.runFor(10_000);
  }
  await editor(page).press("a");
  await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
  await expect(page.locator("#complete-summary")).toContainText("in 1:");
});

test("copy puts the exact draft on the clipboard", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "clipboard read permission is Chromium-only in Playwright");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await winWordsGoal(page, "Title");
  await page.getByRole("button", { name: "Copy to clipboard" }).click();
  await expect(page.locator("#export-msg")).toHaveText("Copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(DRAFT);
});

test("download creates a correctly named .md with an H1 title", async ({ page }) => {
  await winWordsGoal(page, "On Boredom, Mostly");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download .md" }).click(),
  ]);
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  expect(download.suggestedFilename()).toBe(`${today}-on-boredom-mostly.md`);
  const body = await readFile((await download.path())!, "utf8");
  expect(body).toBe(`# On Boredom, Mostly\n\n${DRAFT}\n`);
});

test("download .txt without a title is named draft", async ({ page }) => {
  await winWordsGoal(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: ".txt" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^\d{4}-\d{2}-\d{2}-draft\.txt$/);
});

test("a completed draft survives a refresh until exported", async ({ page }) => {
  await winWordsGoal(page, "Kept");
  await caretToEndOf(page.locator("#final"));
  await page.locator("#final").pressSequentially(" edited");
  page.on("dialog", (d) => d.accept());
  await page.reload();
  await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
  await expectText(page.locator("#final"), DRAFT + " edited");
  await expect(page.locator("#complete-title")).toHaveText("Kept");

  // Once exported and dismissed, it's gone.
  await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download .md" }).click()]);
  await page.getByRole("button", { name: "Write another" }).click();
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeVisible();
});

test("leaving with an unexported draft asks for confirmation", async ({ page }) => {
  await winWordsGoal(page);
  const dialogs: string[] = [];
  page.on("dialog", async (d) => {
    dialogs.push(d.type());
    await d.dismiss();
  });
  await page.getByRole("button", { name: "Write another" }).click();
  expect(dialogs).toEqual(["confirm"]);
  await expect(page.locator("#final")).toBeVisible(); // dismissed: still here

  await page.close({ runBeforeUnload: true });
  await expect.poll(() => dialogs).toEqual(["confirm", "beforeunload"]);
});

test("no confirmation once exported", async ({ page }) => {
  await winWordsGoal(page);
  await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download .md" }).click()]);
  let prompted = false;
  page.on("dialog", (d) => {
    prompted = true;
    void d.accept();
  });
  await page.getByRole("button", { name: "Write another" }).click();
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeVisible();
  expect(prompted).toBe(false);
});

test("an in-progress draft is never persisted", async ({ page }) => {
  await open(page, { goalType: "words", amount: 500, grace: 15 });
  await start(page);
  await editor(page).pressSequentially("secret unfinished words");
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toContain("secret");
  await page.reload();
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeVisible();
});

test("Write another starts from a blank prompt", async ({ page }) => {
  await winWordsGoal(page, "An old prompt");
  await page.getByRole("button", { name: "Download .md" }).click();
  await page.getByRole("button", { name: "Write another" }).click();
  await expect(page.locator("#title")).toHaveValue("");
  await page.reload();
  await expect(page.locator("#title")).toHaveValue("");
});
