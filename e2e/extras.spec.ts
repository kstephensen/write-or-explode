import type { Page } from "@playwright/test";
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

test("a long prompt wraps so all of it shows, and stays one line of text", async ({ page }) => {
  await open(page);
  const title = page.locator("#title");
  const oneLine = await title.evaluate((el) => el.clientHeight);
  await title.fill("If you could send one letter to yourself ten years ago,\nbut only one paragraph long, what would you warn about and what would you leave alone?");
  await expect(title).toHaveValue(/ten years ago, but only/);
  const { client, scroll } = await title.evaluate((el) => ({ client: el.clientHeight, scroll: el.scrollHeight }));
  expect(client).toBeGreaterThan(oneLine);
  expect(scroll).toBeLessThanOrEqual(client + 1);
});

test("the home page explains the app and links Privacy, Terms and the source, signed out", async ({ page }) => {
  await open(page);
  const about = page.getByRole("region", { name: "About Write or Explode" });
  await expect(about).toBeVisible();
  await expect(about).toContainText("Signing in with Google is optional");
  await expect(about).toContainText("Save to Drive");
  await expect(page.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");
  await expect(page.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms");
  const source = page.getByRole("link", { name: "Source" });
  await expect(source).toHaveAttribute("href", "https://github.com/kstephensen/write-or-explode");
  await expect(source).toHaveAttribute("target", "_blank");
});

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("woe.settings")!));

test("the home page is ready to type: the first keystroke starts writing and hides everything else", async ({ page }) => {
  await open(page);
  await expect(editor(page)).toBeFocused();
  await expect(page.locator("#setup-form")).toBeVisible();
  await expect(page.locator("#about")).toBeVisible();
  await page.keyboard.type("Hello");
  await expect(page.locator("#screen-writing")).toHaveAttribute("data-phase", "writing");
  await expect(page.locator("#setup-form")).toBeHidden();
  await expect(page.locator("#about")).toBeHidden();
  await expect(page.locator("#title")).toHaveJSProperty("readOnly", true);
});

test("the settings bar: a click picks a preset, and custom takes any value in range", async ({ page }) => {
  await open(page, { goalType: "minutes", amount: 15, grace: 5 });
  await expect(page.getByRole("radio", { name: "15", exact: true })).toBeChecked();
  await expect(page.getByRole("radio", { name: "5s", exact: true })).toBeChecked();
  await page.getByRole("radio", { name: "30", exact: true }).click();
  expect(await saved(page)).toMatchObject({ goalType: "minutes", minutes: 30 });

  await page.getByRole("radio", { name: "words", exact: true }).click();
  await expect(page.getByRole("radio", { name: "500", exact: true })).toBeChecked();
  await page.locator("#goal-amount").fill("750");
  await page.locator("#goal-amount").press("Enter"); // on to the draft, keeping the value
  await expect(editor(page)).toBeFocused();
  await expect(page.locator("#goal-amount")).toHaveValue("750");
  await expect(page.locator("#goal-presets input:checked")).toHaveCount(0);
  expect(await saved(page)).toMatchObject({ goalType: "words", words: 750, minutes: 30 });

  await page.getByRole("radio", { name: "minutes", exact: true }).click(); // each goal type keeps its own amount
  await expect(page.getByRole("radio", { name: "30", exact: true })).toBeChecked();
  await expect(page.locator("#goal-amount")).toHaveValue("");
});

test("Enter in the prompt goes on to the draft, and a letter typed on a setting starts writing", async ({ page }) => {
  await open(page, { hardcore: true });
  await page.locator("#title").fill("Harbor");
  await page.locator("#title").press("Enter");
  await expect(editor(page)).toBeFocused();
  expect(await saved(page)).toMatchObject({ title: "Harbor" });

  await page.getByLabel("hardcore").focus();
  await page.keyboard.type("x");
  await expect(editor(page)).toHaveText("x");
  await expect(page.locator("#screen-writing")).toHaveAttribute("data-phase", "writing");
  expect(await saved(page)).toMatchObject({ hardcore: true, title: "Harbor" });
});

test("a setting changed on the home page applies to the session it starts", async ({ page }) => {
  await open(page, { goalType: "words", amount: 500, grace: 15 });
  await page.locator("#goal-amount").fill("50");
  await page.locator("#goal-amount").press("Enter");
  await editor(page).pressSequentially(words(50));
  await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
});

test("settings are remembered between visits", async ({ page }) => {
  await open(page, { goalType: "minutes", amount: 15 });
  await page.getByRole("radio", { name: "words", exact: true }).click();
  await page.locator("#goal-amount").fill("750");
  await page.locator("#goal-amount").press("Enter");
  await page.locator("#grace").fill("9");
  await page.locator("#grace").press("Enter");
  await page.getByLabel("hide text").check();
  await page.getByLabel("hardcore").uncheck();
  await page.reload();
  await expect(page.getByRole("radio", { name: "words", exact: true })).toBeChecked();
  await expect(page.locator("#goal-amount")).toHaveValue("750");
  await expect(page.locator("#grace")).toHaveValue("9");
  await expect(page.getByLabel("hide text")).toBeChecked();
  await expect(page.getByLabel("hardcore")).not.toBeChecked();
});

test("out-of-range goals are clamped", async ({ page }) => {
  await open(page, { goalType: "minutes" });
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
  await page.mouse.move(0, 0); // off New draft, which can sit right where the streak line appears
  await expect(page.locator("#stats")).toHaveText("1 day streak · 50 words this week");

  // Point at the streak line: the card shows the last 26 weeks, with today shaded.
  const card = page.locator("#stats-card");
  await expect(card).toBeHidden();
  await page.locator("#stats").hover();
  await expect(card).toBeVisible();
  await expect(card.locator(".heat-cell.today")).toHaveAttribute("data-level", "1");
  await expect(card.locator(".stats-fig").first()).toHaveText("1day streak");
  await card.locator(".heat-cell.today").hover();
  await expect(card.locator(".heat-detail")).toContainText("50 words · 1 finished · best day");
  await expect(card.locator(".heat-cell.best")).toHaveAttribute("data-day", /\d{4}-\d{2}-\d{2}/);
  // Keyboard: focus opens it, Esc closes it.
  await page.mouse.move(0, 0);
  await expect(card).toBeHidden();
  await page.locator("#stats").focus();
  await expect(card).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
});

test("a lost session is recorded but adds no words", async ({ page }) => {
  await open(page, { goalType: "words", amount: 500, grace: 3 });
  await start(page);
  await editor(page).pressSequentially("gone soon");
  await page.clock.runFor(3500);
  await expect(page.locator("#gone-line")).toBeVisible(); // straight back on the home page
  await expect(page.locator("#setup-form")).toBeVisible();
  await expect(page.locator("#stats")).toHaveText("0 day streak · 0 words this week");
  const history = await page.evaluate(() => JSON.parse(localStorage.getItem("woe.history")!));
  expect(history).toMatchObject([{ won: false, words: 2, goalType: "words", goalAmount: 500 }]);
});

test("full screen toggles from the button and ?fullscreen=1 enters on first gesture", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "headless WebKit has no Fullscreen API");
  await open(page, {}, "?fullscreen=1");
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  await page.locator(".brand h1").click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await expect(page.locator("#btn-fullscreen")).toHaveAttribute("aria-label", "Exit full screen");
  await page.locator("#btn-fullscreen").click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
});

test("a setting's tooltip steps aside after Enter from its custom field, and comes back when the mouse moves", async ({ page }) => {
  await open(page);
  const grace = page.locator('fieldset[aria-label="Grace period"]');
  const tipShown = () =>
    grace.evaluate((el) => {
      const tip = getComputedStyle(el, "::after");
      return tip.visibility === "visible" && tip.display !== "none";
    });
  await page.locator("#grace").click();
  await page.keyboard.type("7");
  await page.keyboard.press("Enter");
  await expect(editor(page)).toBeFocused();
  await expect.poll(tipShown).toBe(false);
  const box = (await page.locator("#grace").boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 2);
  await page.mouse.move(box.x + 12, box.y + 6);
  await expect.poll(tipShown).toBe(true);
});
