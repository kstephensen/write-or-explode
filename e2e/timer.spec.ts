import { expect, test } from "@playwright/test";
import { editor, expectText, open, start, textOf } from "./helpers";

test("idle past the grace period deletes the draft", async ({ page }) => {
  await open(page, { grace: 5 });
  await start(page);
  await editor(page).pressSequentially("hello there");
  await page.clock.runFor(4000);
  await expect(page.locator("#screen-writing")).toHaveClass(/warning/);
  await page.clock.runFor(1200);
  await expect(page.getByText("Gone. Start again.")).toBeVisible();
  await expectText(editor(page), "");
  await expect(page.locator("#lost-detail")).toHaveText("2 words, deleted.");

  await page.getByRole("button", { name: "Start again" }).click();
  await expect(editor(page)).toBeVisible();
  await expectText(editor(page), "");
});

test("typing during the warning restores the normal display", async ({ page }) => {
  await open(page, { grace: 5 });
  await start(page);
  await editor(page).pressSequentially("hello");
  await page.clock.runFor(4000);
  await expect(page.locator("#screen-writing")).toHaveClass(/warning/);
  await editor(page).press("x");
  await expect(page.locator("#screen-writing")).not.toHaveClass(/warning/);
  await page.clock.runFor(4000);
  await expect(page.getByText("Gone. Start again.")).toBeHidden();
  await expectText(editor(page), "hellox");
});

test("the timer does not start until the first keystroke", async ({ page }) => {
  await open(page, { grace: 3 });
  await start(page);
  await page.clock.runFor(30_000);
  await expect(editor(page)).toBeVisible();
  await expect(page.getByText("Gone. Start again.")).toBeHidden();
});

test("a lost draft can't be brought back with undo", async ({ page }) => {
  await open(page, { grace: 3, hardcore: false });
  await start(page);
  await editor(page).pressSequentially("lost forever");
  await page.clock.runFor(3500);
  await page.getByRole("button", { name: "Start again" }).click();
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  await editor(page).press(`${mod}+z`);
  await editor(page).press(`${mod}+z`);
  await expect.poll(() => textOf(editor(page))).not.toMatch(/lost/);
});

test("losing plays the pixel explosion, then shows Gone", async ({ page }) => {
  await open(page, { grace: 3 });
  await start(page);
  await editor(page).pressSequentially("about to blow");
  await page.clock.runFor(3100);
  await expect(page.locator("canvas.explosion")).toBeVisible();
  await expectText(editor(page), ""); // the text goes with the blast
  await expect(page.getByText("Gone. Start again.")).toBeHidden();
  await page.clock.runFor(1500);
  await expect(page.getByText("Gone. Start again.")).toBeVisible();
  await expect(page.locator("canvas.explosion")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Start again" })).toBeFocused();
});

test("with reduced motion there's no explosion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, { grace: 3 });
  await start(page);
  await editor(page).pressSequentially("calmly gone");
  await page.clock.runFor(3100);
  await expect(page.getByText("Gone. Start again.")).toBeVisible();
  await expect(page.locator("canvas.explosion")).toHaveCount(0);
});
