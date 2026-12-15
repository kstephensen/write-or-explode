import { expect, test } from "./test";
import prompts from "../src/setup/prompts.json" with { type: "json" };
import { editor, open, start, words } from "./helpers";

test("Random prompt fills the title from the prompt list and is remembered", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Random prompt" }).click();
  const title = await page.locator("#title").inputValue();
  expect(prompts).toContain(title);
  await page.reload();
  await expect(page.locator("#title")).toHaveValue(title);
});

test("the start page explains the app and links Privacy and Terms, signed out", async ({ page }) => {
  await open(page);
  const about = page.getByRole("region", { name: "About Write or Explode" });
  await expect(about).toBeVisible();
  await expect(about).toContainText("Sign in with Google");
  await expect(about).toContainText("Save to Drive");
  await expect(about.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
  await expect(about.getByRole("link", { name: "Terms of Service" })).toHaveAttribute("href", "/terms");
});

test("the start page shows the settings as one line; Change opens them", async ({ page }) => {
  await open(page, { goalType: "minutes", amount: 15, grace: 5, hardcore: true });
  await expect(page.locator("#settings")).toBeHidden();
  await expect(page.locator("#setup-summary")).toHaveText("15 minutes · 5s grace · hardcore");
  await page.locator("#btn-adjust").focus();
  await page.keyboard.press("Space"); // from the keyboard, focus moves into the settings
  await expect(page.locator("#settings")).toBeVisible();
  await expect(page.locator("#goal-amount")).toBeFocused();
  await page.locator("#goal-amount").fill("20");
  await page.locator("#goal-amount").press("Tab");
  await page.getByLabel(/Hide text/).check();
  await expect(page.locator("#setup-summary")).toHaveText("20 minutes · 5s grace · hardcore · hidden text");
  await page.getByLabel(/Hide text/).press("Escape");
  await expect(page.locator("#settings")).toBeHidden();
  await expect(page.locator("#btn-adjust")).toBeFocused();
});

test("Enter starts writing, from the prompt or from nowhere in particular", async ({ page }) => {
  await open(page);
  await page.locator("#title").fill("Harbor");
  await page.locator("#title").press("Enter");
  await expect(editor(page)).toBeVisible();

  await open(page);
  await page.locator("body").press("Enter");
  await expect(editor(page)).toBeVisible();
});

for (const target of ["#btn-adjust", "#btn-prompt", "#hardcore", "#grace"]) {
  test(`Enter on ${target} starts writing and never opens or changes a setting`, async ({ page }) => {
    await open(page, { hardcore: true });
    if (target !== "#btn-adjust" && target !== "#btn-prompt") await page.locator("#btn-adjust").click();
    await page.locator(target).focus();
    await page.keyboard.press("Enter");
    await expect(editor(page)).toBeVisible();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("woe.settings")!));
    expect(saved).toMatchObject({ hardcore: true, title: "" });
  });
}

test("settings are remembered between visits", async ({ page }) => {
  await open(page, { goalType: "minutes", amount: 15 });
  await page.getByRole("button", { name: /Change/ }).click();
  await page.getByText("words", { exact: true }).click();
  await page.locator("#goal-amount").fill("750");
  await page.locator("#goal-amount").blur();
  await page.locator("#grace").fill("9");
  await page.getByLabel(/Hide text/).check();
  await page.getByLabel(/Hardcore/).uncheck();
  await page.reload();
  await page.getByRole("button", { name: /Change/ }).click();
  await expect(page.locator('input[value="words"]')).toBeChecked();
  await expect(page.locator("#goal-amount")).toHaveValue("750");
  await expect(page.locator("#grace")).toHaveValue("9");
  await expect(page.getByLabel(/Hide text/)).toBeChecked();
  await expect(page.getByLabel(/Hardcore/)).not.toBeChecked();
});

test("out-of-range goals are clamped", async ({ page }) => {
  await open(page, { goalType: "minutes" });
  await page.getByRole("button", { name: /Change/ }).click();
  await page.locator("#goal-amount").fill("999");
  await page.locator("#goal-amount").blur();
  await expect(page.locator("#goal-amount")).toHaveValue("180");
});

test("stats show streak and words this week after a session", async ({ page }) => {
  await open(page, { goalType: "words", amount: 50, grace: 15 });
  await expect(page.locator("#stats")).toBeHidden();
  await start(page);
  await editor(page).pressSequentially(words(50));
  await page.locator('[data-cmd="download"]').click();
  await page.locator('[data-cmd="new"]').click();
  await expect(page.locator("#stats")).toHaveText("1 day streak · 50 words this week");
});

test("a lost session is recorded but adds no words", async ({ page }) => {
  await open(page, { goalType: "words", amount: 500, grace: 3 });
  await start(page);
  await editor(page).pressSequentially("gone soon");
  await page.clock.runFor(3500);
  await page.getByRole("button", { name: "Change settings" }).click();
  await expect(page.locator("#settings")).toBeVisible(); // opens straight to the settings
  await expect(page.locator("#stats")).toHaveText("0 day streak · 0 words this week");
  const history = await page.evaluate(() => JSON.parse(localStorage.getItem("woe.history")!));
  expect(history).toMatchObject([{ won: false, words: 2, goalType: "words", goalAmount: 500 }]);
});

test("full screen toggles from the button and ?fullscreen=1 enters on first gesture", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "headless WebKit has no Fullscreen API");
  await open(page, {}, "?fullscreen=1");
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  await page.locator(".setup").click({ position: { x: 5, y: 5 } });
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await expect(page.locator("#btn-fullscreen")).toHaveText("Exit full screen");
  await page.locator("#btn-fullscreen").click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
});
