import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "./test";
import { cmd, expectHome, expectText } from "./helpers";

/** Open on the Done screen with a finished draft (real clock: the dictionary loads on a timer). */
async function openWithDraft(page: Page, text: string): Promise<void> {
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

const CLEAN = "The fog came off the water like smoke.\nWe walked to the harbor.";
const TYPOS = "Teh fog came off teh water. Kasen saw a wierd brwon boat.";
const msg = (page: Page) => page.locator("#export-msg");

test("the caret starts in the draft, and no bar item is highlighted", async ({ page }) => {
  await openWithDraft(page, CLEAN);
  await expect(page.locator("#final")).toBeFocused();
  await expect(page.locator("#typos-note")).toHaveText("No typos");
  const colors = () =>
    page.locator("#bar-actions .cmd:visible").evaluateAll((els) => [...new Set(els.map((e) => getComputedStyle(e).color))]);
  expect(await colors()).toHaveLength(1);
  await cmd(page, "copy").click();
  await page.mouse.move(0, 0);
  await expect.poll(colors).toHaveLength(1); // once the hover color has faded back
});

test("Cmd/Ctrl+S downloads in the chosen format, and the format is remembered", async ({ page }) => {
  await openWithDraft(page, CLEAN);
  let dl = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+s");
  expect((await dl).suggestedFilename()).toMatch(/\.md$/);
  await expect(msg(page)).toContainText("Exported");

  await cmd(page, "download").hover(); // the format card

  await cmd(page, "format-txt").click();
  await expect(page.locator("#fmt-current")).toHaveText(".txt");
  dl = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+s");
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/\.txt$/);
  expect(await readFile((await file.path())!, "utf8")).toContain("We walked to the harbor.");
  await page.reload();
  await expect(page.locator("#fmt-current")).toHaveText(".txt");
});

test("picking a format in Export's card doesn't change Export's width", async ({ page }) => {
  await openWithDraft(page, CLEAN);
  await page.evaluate(() => document.fonts.ready); // measure in the final font
  const width = async () => (await cmd(page, "download").boundingBox())!.width;
  const md = await width();
  await cmd(page, "download").hover();
  await cmd(page, "format-txt").click();
  await expect(page.getByRole("button", { name: "Export .txt" })).toBeVisible();
  await expect(page.locator('[data-cmd="format-txt"]')).toHaveAttribute("aria-pressed", "true");
  expect(await width()).toBe(md);
});

test("Cmd/Ctrl+C with nothing selected copies the whole draft", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "clipboard read permission is Chromium-only in Playwright");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openWithDraft(page, CLEAN);
  await page.keyboard.press("ControlOrMeta+c");
  await expect(msg(page)).toHaveText("Copied ✓");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(CLEAN);

  // With a selection, it's an ordinary copy.
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await page.locator("#final").press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("We walked to the harbor.");
});

test("Cmd/Ctrl+Enter asks first when unexported: Esc keeps editing, Enter discards", async ({ page }) => {
  await openWithDraft(page, CLEAN);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.locator("#new-confirm")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#new-confirm")).toBeHidden();
  await expectText(page.locator("#final"), CLEAN); // Enter didn't leak into the draft

  await page.keyboard.press("ControlOrMeta+Enter");
  await page.keyboard.press("Enter");
  await expectHome(page);
});

test("from the confirm row, Cmd/Ctrl+S downloads then starts a new draft", async ({ page }) => {
  await openWithDraft(page, CLEAN);
  await page.keyboard.press("ControlOrMeta+Enter");
  const dl = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+s");
  await dl;
  await expectHome(page);
});

test("the question is a card over the draft: a click outside keeps editing, and nothing leaks in", async ({ page }) => {
  await openWithDraft(page, CLEAN);
  await page.keyboard.press("ControlOrMeta+Enter");
  const dialog = page.getByRole("dialog", { name: "Start a new draft?" });
  await expect(dialog).toBeVisible();
  await page.keyboard.type("x"); // stray keys do nothing while it asks
  await expect(dialog).toBeVisible();
  await page.mouse.click(5, 5); // outside the card
  await expect(dialog).toBeHidden();
  await expectText(page.locator("#final"), CLEAN);
  await expect(page.locator("#final")).toBeFocused();
});

test("Cmd/Ctrl+Enter after exporting goes straight to a new draft", async ({ page }) => {
  await openWithDraft(page, CLEAN);
  const dl = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+s");
  await dl;
  await page.keyboard.press("ControlOrMeta+Enter");
  await expectHome(page);
});

test("auto-fix changes only clear typos, and Cmd/Ctrl+Z undoes it", async ({ page }) => {
  await openWithDraft(page, TYPOS);
  await expect(page.locator("#n-auto")).toHaveText("2"); // teh (×2) and brwon
  await expect(page.locator("#n-review")).toHaveText("4"); // plus Kasen and wierd

  await page.keyboard.press("Alt+Shift+KeyS");
  await expectText(page.locator("#final"), "The fog came off the water. Kasen saw a wierd brown boat.");
  await expect(msg(page)).toContainText("Fixed 2 typos ✓");
  await expect(msg(page)).toContainText("2 to look at");
  await expect(page.locator("#n-review")).toHaveText("2");

  await page.keyboard.press("ControlOrMeta+z");
  await expectText(page.locator("#final"), TYPOS);
  await expect(msg(page)).toHaveText("Auto-fix undone.");
});

test("hovering Auto-fix previews the changes, and unticked words are left alone", async ({ page }) => {
  await openWithDraft(page, TYPOS);
  await cmd(page, "autofix").hover();
  const rows = page.locator("#fix-list li");
  await expect(page.locator("#fix-preview")).toBeVisible();
  await expect(rows).toHaveText([/Teh\s*→\s*The\s*×2/, /brwon\s*→\s*brown/]);

  await rows.filter({ hasText: "brwon" }).locator("input").uncheck();
  await expect(page.locator("#n-auto")).toHaveText("1");
  await cmd(page, "autofix").click();
  await expectText(page.locator("#final"), "The fog came off the water. Kasen saw a wierd brwon boat.");
});

test("typing after an auto-fix drops the undo offer", async ({ page }) => {
  await openWithDraft(page, TYPOS);
  await expect(page.locator("#n-auto")).toHaveText("2");
  await page.keyboard.press("Alt+Shift+KeyS");
  await expect(msg(page)).toContainText("Undo");
  await page.keyboard.type("!");
  await expect(msg(page)).toHaveText("");
});

test("confirmations fade from the bar after a few seconds", async ({ page }) => {
  await page.clock.install();
  await openWithDraft(page, TYPOS);
  await expect(page.locator("#n-auto")).toHaveText("2");
  await page.keyboard.press("Alt+Shift+KeyS");
  await expect(msg(page)).toContainText("Fixed 2 typos ✓");
  await page.clock.runFor(3000);
  await expect(msg(page)).toContainText("Fixed 2 typos ✓"); // still there to act on
  await page.clock.runFor(1500);
  await expect(msg(page)).toHaveText("");
  // ⌘Z still undoes it, until you type.
  await page.keyboard.press("ControlOrMeta+z");
  await expectText(page.locator("#final"), TYPOS);
});

test("pointing at a typo in the auto-fix preview marks it in the draft", async ({ page }) => {
  await openWithDraft(page, TYPOS);
  await cmd(page, "autofix").hover();
  const peek = () =>
    page.evaluate(() => {
      const h = CSS.highlights.get("fixpeek");
      return h ? [...h].map((r) => (r as Range).toString()) : [];
    });
  await page.locator("#fix-list li", { hasText: "Teh" }).hover();
  await expect.poll(peek).toEqual(["Teh", "teh"]); // every occurrence
  await page.locator("#fix-list li", { hasText: "brwon" }).hover();
  await expect.poll(peek).toEqual(["brwon"]);
  await page.mouse.move(5, 5); // away: the preview closes and the mark goes
  await expect(page.locator("#fix-preview")).toBeHidden();
  await expect.poll(peek).toEqual([]);
});

test("a typo off screen scrolls into view when its row is pointed at", async ({ page }) => {
  const long = Array.from({ length: 60 }, (_, i) => `Line ${i} of the harbor walk.`).join("\n") + "\nThe end came brwon and quiet.";
  await openWithDraft(page, long);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator("#n-auto")).toHaveText("1");
  await cmd(page, "autofix").hover();
  await page.locator("#fix-list li", { hasText: "brwon" }).hover();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const r = [...CSS.highlights.get("fixpeek")!][0] as Range;
        const b = r.getBoundingClientRect();
        return b.top > 0 && b.bottom < innerHeight;
      }),
    )
    .toBe(true);
});
