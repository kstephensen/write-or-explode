import { readFile } from "node:fs/promises";
import { expect, test } from "./test";
import { caretToEndOf, cmd, editor, expectHome, expectText, open, start, words } from "./helpers";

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

test("the summary keeps the challenge result while the draft is edited", async ({ page }) => {
  await winWordsGoal(page);
  const summary = page.locator("#complete-summary");
  await expect(summary).toContainText("50 words");
  await caretToEndOf(page.locator("#final"));
  await page.locator("#final").pressSequentially(" more words after the finish");
  await expect(summary).toContainText("50 words");
  // And after a refresh restores the edited draft.
  page.on("dialog", (d) => void d.accept());
  await page.reload();
  await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
  await expect(summary).toContainText("50 words");
});

/** Top of the caret's line, in viewport px. */
const caretTop = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const sel = getSelection()!;
    return sel.rangeCount ? (sel.getRangeAt(0).getClientRects()[0]?.top ?? null) : null;
  });

for (const [name, count, title] of [
  ["a short draft", 50, "A prompt"],
  ["a short draft with no prompt", 50, ""],
  ["a draft longer than the screen", 400, "A prompt"],
] as const) {
  test(`finishing keeps ${name} where it was on screen`, async ({ page }) => {
    await open(page, { goalType: "words", amount: count, grace: 15, title });
    await start(page);
    await editor(page).pressSequentially(words(count - 1) + " ");
    const before = { top: await editor(page).evaluate((e) => e.getBoundingClientRect().top), caret: await caretTop(page) };
    await editor(page).press("x"); // the last word: done
    await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
    const caret = await caretTop(page);
    expect(Math.abs(caret! - before.caret!)).toBeLessThanOrEqual(2);
    if (count === 50) {
      const top = await page.locator("#final").evaluate((e) => e.getBoundingClientRect().top);
      expect(Math.abs(top - before.top)).toBeLessThanOrEqual(1);
    }
  });
}

test("the Done summary shows the streak the draft just earned", async ({ page }) => {
  await winWordsGoal(page);
  await expect(page.locator("#complete-summary")).toHaveText(/^50 words in \d+:\d\d · 1 day streak$/);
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
  await cmd(page, "copy").click();
  await expect(page.locator("#export-msg")).toHaveText("Copied ✓");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(DRAFT);
});

test("download creates a correctly named .md with an H1 title", async ({ page }) => {
  await winWordsGoal(page, "On Boredom, Mostly");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    cmd(page, "download").click(),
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
  await cmd(page, "download").hover(); // the format card
  await cmd(page, "format-txt").click();
  await expect(page.locator("#fmt-current")).toHaveText(".txt");
  const [download] = await Promise.all([page.waitForEvent("download"), cmd(page, "download").click()]);
  expect(download.suggestedFilename()).toMatch(/^\d{4}-\d{2}-\d{2}-draft\.txt$/);
});

test("a completed draft survives a refresh until exported", async ({ page }) => {
  await winWordsGoal(page, "Kept");
  await caretToEndOf(page.locator("#final"));
  await page.locator("#final").pressSequentially(" edited");
  page.on("dialog", (d) => void d.accept());
  await page.reload();
  await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
  await expectText(page.locator("#final"), DRAFT + " edited");
  await expect(page.locator("#complete-title")).toHaveText("Kept");

  // Once exported and dismissed, it's gone.
  await Promise.all([page.waitForEvent("download"), cmd(page, "download").click()]);
  await cmd(page, "new").click();
  await expectHome(page);
  await page.reload();
  await expectHome(page);
});

test("a new draft with an unexported one asks first, in the bar", async ({ page }) => {
  await winWordsGoal(page);
  await cmd(page, "new").click();
  const dialog = page.getByRole("dialog", { name: "Start a new draft?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("hasn’t been copied, exported or saved to Drive");
  await cmd(page, "stay").click(); // keep editing
  await expect(dialog).toBeHidden();
  await expect(page.locator("#final")).toBeVisible();

  await cmd(page, "new").click();
  await cmd(page, "discard").click();
  await expectHome(page);
});

test("leaving the page with an unexported draft asks the browser to confirm", async ({ page }) => {
  await winWordsGoal(page);
  const dialogs: string[] = [];
  page.on("dialog", async (d) => {
    dialogs.push(d.type());
    await d.dismiss();
  });
  // WebKit only shows the prompt after a clear user gesture on the page.
  await page.locator("#final").click();
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => dialogs).toEqual(["beforeunload"]);
});

test("no confirmation once exported", async ({ page }) => {
  await winWordsGoal(page);
  await Promise.all([page.waitForEvent("download"), cmd(page, "download").click()]);
  await cmd(page, "new").click();
  await expectHome(page);
});

test("an in-progress draft is never persisted", async ({ page }) => {
  await open(page, { goalType: "words", amount: 500, grace: 15 });
  await start(page);
  await editor(page).pressSequentially("secret unfinished words");
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toContain("secret");
  await page.reload();
  await expectHome(page);
});

test("after exporting, a reload starts from a blank prompt too", async ({ page }) => {
  await winWordsGoal(page, "An old prompt");
  await expect(page.locator("#complete-title")).toHaveText("An old prompt");
  await cmd(page, "download").click();
  await page.reload();
  await expectHome(page);
  await expect(page.locator("#title")).toHaveValue("");
});

test("New draft starts from a blank prompt", async ({ page }) => {
  await winWordsGoal(page, "An old prompt");
  await cmd(page, "download").click();
  await cmd(page, "new").click();
  await expect(page.locator("#title")).toHaveValue("");
  await page.reload();
  await expect(page.locator("#title")).toHaveValue("");
});
