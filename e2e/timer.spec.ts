import { expect, test } from "./test";
import { editor, expectHome, expectText, open, start, textOf } from "./helpers";

const gone = (page: import("@playwright/test").Page) => page.locator("#gone-line");

test("idle past the grace period deletes the draft", async ({ page }) => {
  await open(page, { grace: 5 });
  await start(page);
  await editor(page).pressSequentially("hello there");
  await page.clock.runFor(4000);
  await expect(page.locator("#screen-writing")).toHaveClass(/warning/);
  await page.clock.runFor(1200);
  // Straight back to the home page, with the loss noted beside the name.
  await expect(gone(page)).toHaveText("Gone. 2 words, deleted.");
  await expectHome(page);
  await expectText(editor(page), "");
  await expect(editor(page)).toBeFocused();

  // Start again by typing; the note goes.
  await page.keyboard.type("again");
  await expectText(editor(page), "again");
  await expect(page.locator("#screen-writing")).toHaveAttribute("data-phase", "writing");
  await expect(gone(page)).toBeHidden();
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
  await expect(gone(page)).toBeHidden();
  await expectText(editor(page), "hellox");
});

test("the timer does not start until the first keystroke", async ({ page }) => {
  await open(page, { grace: 3 });
  await start(page);
  await page.clock.runFor(30_000);
  await expect(editor(page)).toBeVisible();
  await expect(gone(page)).toBeHidden();
});

test("a lost draft can't be brought back with undo", async ({ page }) => {
  await open(page, { grace: 3, hardcore: false });
  await start(page);
  await editor(page).pressSequentially("lost forever");
  await page.clock.runFor(3500);
  await expect(gone(page)).toBeVisible();
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  await editor(page).press(`${mod}+z`);
  await editor(page).press(`${mod}+z`);
  await expect.poll(() => textOf(editor(page))).not.toMatch(/lost/);
});

test("losing plays the pixel explosion, then comes back to the home page with Gone", async ({ page }) => {
  await open(page, { grace: 3 });
  await start(page);
  await editor(page).pressSequentially("about to blow");
  await page.clock.runFor(3100);
  await expect(page.locator("canvas.explosion")).toBeVisible();
  await expectText(editor(page), ""); // the text goes with the blast
  await expect(gone(page)).toBeHidden();
  await page.clock.runFor(1500);
  await expect(gone(page)).toHaveText("Gone. 3 words, deleted.");
  await expect(page.locator("canvas.explosion")).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
});

test("with reduced motion there's no explosion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, { grace: 3 });
  await start(page);
  await editor(page).pressSequentially("calmly gone");
  await page.clock.runFor(3100);
  await expect(gone(page)).toBeVisible();
  await expect(page.locator("canvas.explosion")).toHaveCount(0);
});
