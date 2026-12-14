import { expect, test } from "@playwright/test";
import { editor, expectText, open, start, words } from "./helpers";

test("progress bar and status line track a words goal", async ({ page }) => {
  await open(page, { goalType: "words", amount: 100 });
  await start(page);
  await expect(page.locator("#status")).toHaveText("0 / 100 words · 0:00");
  await editor(page).pressSequentially(words(25) + " ");
  await expect(page.locator(".progress")).toHaveAttribute("aria-valuenow", "25");
  await expect(page.locator("#status")).toContainText("25 / 100 words");
  await expect(page.locator("body")).toHaveClass(/typing/);
});

test("progress bar tracks a minutes goal", async ({ page }) => {
  await open(page, { goalType: "minutes", amount: 10, grace: 15 });
  await start(page);
  await editor(page).pressSequentially("go");
  for (let i = 0; i < 6; i++) {
    await page.clock.runFor(10_000);
    await editor(page).press("a");
  }
  await expect(page.locator(".progress")).toHaveAttribute("aria-valuenow", "10");
  await expect(page.locator("#status")).toContainText("1:00 of 10 min");
});

test("hide-text mode shows only the current line but keeps everything", async ({ page }) => {
  await open(page, { hideText: true, goalType: "words", amount: 500, grace: 15 });
  await start(page);
  await expect(editor(page)).toBeFocused();
  await editor(page).pressSequentially("First line of text.");
  await editor(page).press("Enter");
  await editor(page).pressSequentially("Second line");
  await expect(page.locator("#tail")).toHaveText("Second line");
  await expect(page.locator("#tail")).not.toContainText("First");
  await expectText(editor(page), "First line of text.\nSecond line");
  await editor(page).pressSequentially(" " + "x".repeat(100));
  expect(((await page.locator("#tail").textContent()) ?? "").length).toBe(80);
});

test("chrome hides while typing and returns when the mouse moves", async ({ page }) => {
  await open(page, { goalType: "words", amount: 500, grace: 15 });
  await start(page);
  await page.mouse.move(100, 100);
  await editor(page).pressSequentially("typing along steadily now");
  await expect(page.locator("body")).toHaveClass(/typing/);
  await expect(page.locator("#status")).toHaveCSS("opacity", "0");
  await page.mouse.move(400, 300);
  await expect(page.locator("body")).not.toHaveClass(/typing/);
});
