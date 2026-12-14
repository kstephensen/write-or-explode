import { expect, test } from "@playwright/test";
import { editor, open, start } from "./helpers";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

test.describe("hardcore mode", () => {
  test.beforeEach(async ({ page }) => {
    await open(page, { hardcore: true, goalType: "words", amount: 500, grace: 15 });
    await start(page);
    await editor(page).pressSequentially("The quick brown fox");
  });

  for (const key of [
    "Backspace",
    "Delete",
    "Alt+Backspace",
    "Control+Backspace",
    "Meta+Backspace",
    "ArrowLeft",
    "ArrowUp",
    "Home",
    "End",
    "PageUp",
    "PageDown",
    "Shift+ArrowLeft",
    "Control+h",
    "Control+k",
    `${MOD}+z`,
    `${MOD}+Shift+z`,
    `${MOD}+y`,
    `${MOD}+x`,
    `${MOD}+a`,
    "Tab",
  ]) {
    test(`${key} cannot remove or rewind text`, async ({ page }) => {
      await editor(page).press(key);
      await editor(page).pressSequentially("!");
      await expect(editor(page)).toHaveValue("The quick brown fox!");
    });
  }

  test("paste is blocked", async ({ page }) => {
    await editor(page).evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData("text/plain", "PASTED");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await editor(page).press(`${MOD}+v`);
    await expect(editor(page)).toHaveValue("The quick brown fox");
  });

  test("clicking into the middle keeps the caret at the end", async ({ page }) => {
    const box = (await editor(page).boundingBox())!;
    await page.mouse.click(box.x + 10, box.y + 10);
    await page.mouse.dblclick(box.x + 40, box.y + 10);
    await editor(page).pressSequentially("!");
    await expect(editor(page)).toHaveValue("The quick brown fox!");
  });

  test("programmatic selection is collapsed to the end before typing", async ({ page }) => {
    await editor(page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 3));
    await editor(page).pressSequentially("!");
    await expect(editor(page)).toHaveValue("The quick brown fox!");
  });

  test("beforeinput deletions (mobile keyboards) are cancelled", async ({ page }) => {
    const cancelled = await editor(page).evaluate((el) =>
      ["deleteContentBackward", "deleteWordBackward", "historyUndo", "historyRedo"].map(
        (inputType) => !el.dispatchEvent(new InputEvent("beforeinput", { inputType, bubbles: true, cancelable: true })),
      ),
    );
    expect(cancelled).toEqual([true, true, true, true]);
  });

  test("non-cancelable backwards edits are reverted", async ({ page }) => {
    await editor(page).evaluate((el: HTMLTextAreaElement) => {
      el.value = "The quick";
      el.dispatchEvent(new InputEvent("input", { inputType: "deleteContentBackward", bubbles: true }));
    });
    await expect(editor(page)).toHaveValue("The quick brown fox");
  });

  test("drop is blocked", async ({ page }) => {
    const prevented = await editor(page).evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData("text/plain", "DROPPED");
      return !el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    expect(prevented).toBe(true);
    await expect(editor(page)).toHaveValue("The quick brown fox");
  });
});

test("with hardcore off, backspace works", async ({ page }) => {
  await open(page, { hardcore: false, goalType: "words", amount: 500 });
  await start(page);
  await editor(page).pressSequentially("abc");
  await editor(page).press("Backspace");
  await expect(editor(page)).toHaveValue("ab");
});
