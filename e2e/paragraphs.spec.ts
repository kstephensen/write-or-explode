import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { editor, expectText, open, start, textOf, words } from "./helpers";

/** Vertical gap in px between the first two paragraphs of an editor. */
function gapBetweenParagraphs(loc: Locator): Promise<number> {
  return loc.evaluate((root) => {
    const [a, b] = Array.from(root.children);
    return b.getBoundingClientRect().top - a.getBoundingClientRect().bottom;
  });
}

/** Bottom of the caret in viewport px (falls back to its paragraph's box when empty). */
const caretY = (page: Page) =>
  page.evaluate(() => {
    const sel = getSelection()!;
    const rects = sel.getRangeAt(0).getClientRects();
    if (rects.length) return rects[rects.length - 1].bottom;
    const n = sel.focusNode!;
    return (n instanceof Element ? n : n.parentElement!).getBoundingClientRect().bottom;
  });

test.describe("paragraph spacing", () => {
  test("Enter starts a new paragraph with a gap after the previous one (hardcore on)", async ({ page }) => {
    await open(page, { hardcore: true, goalType: "words", amount: 500, grace: 15 });
    await start(page);
    await editor(page).pressSequentially("First paragraph.");
    await editor(page).press("Enter");
    await editor(page).pressSequentially("Second.");
    await expectText(editor(page), "First paragraph.\nSecond.");
    const gap = await gapBetweenParagraphs(editor(page));
    expect(gap).toBeGreaterThan(10); // 0.75em at 20px = 15px
    expect(gap).toBeLessThan(25); // slight, not a full blank line (~34px)
  });

  test("Shift+Enter also starts a new paragraph", async ({ page }) => {
    await open(page, { hardcore: true, goalType: "words", amount: 500, grace: 15 });
    await start(page);
    await editor(page).pressSequentially("One");
    await editor(page).press("Shift+Enter");
    await editor(page).pressSequentially("Two");
    await expectText(editor(page), "One\nTwo");
    expect(await editor(page).evaluate((el) => el.children.length)).toBe(2);
  });

  test("formatting shortcuts don't add formatting", async ({ page }) => {
    const mod = process.platform === "darwin" ? "Meta" : "Control";
    await open(page, { hardcore: false, goalType: "words", amount: 500, grace: 15 });
    await start(page);
    await editor(page).pressSequentially("plain ");
    await editor(page).press(`${mod}+b`);
    await editor(page).press(`${mod}+i`);
    await editor(page).pressSequentially("text");
    expect(await editor(page).evaluate((el) => el.querySelector("b, strong, i, em, u, span"))).toBeNull();
    await expectText(editor(page), "plain text");
  });

  test("paragraphs carry through to the Done screen, downloads and copy", async ({ page, context, browserName }) => {
    await open(page, { goalType: "words", amount: 50, grace: 15, title: "Paras" });
    await start(page);
    await editor(page).pressSequentially(words(25));
    await editor(page).press("Enter");
    await editor(page).pressSequentially(" " + words(25).replace(/w/g, "x"));
    await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
    const final = page.locator("#final");
    const text = await textOf(final);
    expect(text.split("\n")).toHaveLength(2);
    expect(await gapBetweenParagraphs(final)).toBeGreaterThan(10);

    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download .md" }).click()]);
    const [p1, p2] = text.split("\n");
    expect(await readFile((await dl.path())!, "utf8")).toBe(`# Paras\n\n${p1}\n\n${p2.trimEnd()}\n`);

    if (browserName === "chromium") {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.getByRole("button", { name: "Copy to clipboard" }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
    }
  });

  test("pasting on the Done screen inserts plain text paragraphs", async ({ page }) => {
    await open(page, { goalType: "words", amount: 50, grace: 15 });
    await start(page);
    await editor(page).pressSequentially(words(50));
    const final = page.locator("#final");
    await expect(final).toBeFocused();
    await final.evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData("text/plain", " pasted\nnew para");
      dt.setData("text/html", "<b>pasted</b>");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await expectText(final, words(50) + " pasted\nnew para");
    expect(await final.evaluate((el) => el.querySelector("b"))).toBeNull();
  });
});

test.describe("scrolling while editing", () => {
  test.use({ viewport: { width: 900, height: 500 } });

  async function longDraft(page: Page) {
    await open(page, { goalType: "words", amount: 120, grace: 15, hardcore: true });
    await start(page);
    for (let i = 0; i < 12; i++) {
      await editor(page).pressSequentially(words(10).replace(/w/g, `p${i}w`) + " ");
      if (i < 11) await editor(page).press("Enter");
    }
    await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
  }

  test("while writing, the typing line stays at a steady height", async ({ page }) => {
    await open(page, { goalType: "words", amount: 500, grace: 15, hardcore: true });
    await start(page);
    const ys: number[] = [];
    for (let i = 0; i < 14; i++) {
      await editor(page).pressSequentially("Some words to fill a line or two of text here and keep going. ");
      ys.push(await caretY(page));
      await editor(page).press("Enter");
      ys.push(await caretY(page));
    }
    expect(Math.min(...ys)).toBeGreaterThan(0);
    expect(await editor(page).evaluate((e) => e.scrollTop)).toBeGreaterThan(0); // it really scrolled
    const late = ys.slice(-6);
    expect(Math.max(...late)).toBeLessThan(500 * 0.75);
    expect(Math.max(...late) - Math.min(...late)).toBeLessThan(60);
  });

  test("clicking into a word and typing on the Done screen doesn't scroll", async ({ page }) => {
    await longDraft(page);
    await page.evaluate(() => window.scrollTo(0, 200));
    await page.waitForTimeout(100);
    const before = await page.evaluate(() => window.scrollY);
    const target = page.locator("#final div", { hasText: "p4w3" });
    const box = (await target.boundingBox())!;
    await page.mouse.click(box.x + 30, box.y + 8);
    await page.keyboard.type(" inserted words here");
    // Allow sub-pixel rounding (seen on Linux); the bug this guards against was a jump of hundreds of px.
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - before)).toBeLessThanOrEqual(2);
    await expect(page.locator("#final")).toContainText("inserted words here");
  });

  test("typing at the end of the draft keeps the line steady instead of pinning it to the bottom", async ({ page }) => {
    await longDraft(page);
    const ys: number[] = [];
    for (let i = 0; i < 8; i++) {
      await page.keyboard.type(" more words to make the line wrap around a few times");
      ys.push(await caretY(page));
    }
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0); // it really scrolled
    expect(Math.max(...ys)).toBeLessThan(500 * 0.75);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(60);
  });
});
