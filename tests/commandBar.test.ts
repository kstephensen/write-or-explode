import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CommandBar, isMac, isMod, keyLabel, MESSAGE_MS } from "../src/done/commandBar";

describe("command bar keys", () => {
  it("labels shortcuts for the platform", () => {
    if (isMac) {
      expect(keyLabel("mod S")).toBe("⌘S");
      expect(keyLabel("alt shift S")).toBe("⌥⇧S");
      expect(keyLabel("mod Enter")).toBe("⌘↵");
      expect(keyLabel("mod shift S")).toBe("⌘⇧S");
    } else {
      expect(keyLabel("mod S")).toBe("Ctrl+S");
      expect(keyLabel("alt shift S")).toBe("Alt+Shift+S");
      expect(keyLabel("mod Enter")).toBe("Ctrl+Enter");
      expect(keyLabel("mod shift S")).toBe("Ctrl+Shift+S");
    }
    expect(keyLabel("Esc")).toBe("Esc");
  });

  it("treats Cmd or Ctrl as the modifier", () => {
    expect(isMod(new KeyboardEvent("keydown", { metaKey: true }))).toBe(true);
    expect(isMod(new KeyboardEvent("keydown", { ctrlKey: true }))).toBe(true);
    expect(isMod(new KeyboardEvent("keydown", { altKey: true }))).toBe(false);
  });
});

describe("Save to Drive in the bar", () => {
  function bar(): CommandBar {
    const html = readFileSync(resolve(__dirname, "../index.html"), "utf8");
    document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("</body>"));
    return new CommandBar(() => {}, () => {});
  }
  const shown = (sel: string) => !document.querySelector<HTMLElement>(sel)!.hidden;
  const state = {
    available: true,
    busy: false,
    canChooseFolder: true,
    folderName: "Write or Explode",
    folderHref: null as string | null,
    savedAt: null as Date | null,
  };

  it("is hidden, with the card's Drive row, where Drive can't work", () => {
    bar().setDrive({ ...state, available: false });
    expect(shown("#drive-group")).toBe(false);
    expect(shown("#drive-new")).toBe(false);
    expect(document.querySelector("#confirm-why")!.textContent).toBe("This one hasn’t been copied or downloaded yet.");
  });

  it("shows one Save to Drive button, with its folder in a card", () => {
    const b = bar();
    b.setDrive(state);
    expect(shown("#drive-group")).toBe(true);
    expect(shown("#drive-new")).toBe(true);
    expect(document.querySelectorAll("#drive-group > button")).toHaveLength(1);
    expect(document.querySelector("#confirm-why")!.textContent).toContain("saved to Drive");
    expect(document.querySelector("#drive-folder-name")!.textContent).toBe("Write or Explode");
    expect(shown("#drive-open")).toBe(false); // the app's folder isn't made yet
    expect(shown("#drive-change")).toBe(true);
    expect(document.querySelector("#drive-saved")!.textContent).toBe("Not saved there yet.");

    b.setDrive({
      ...state,
      folderName: "Essays",
      folderHref: "https://drive.google.com/drive/folders/PICKED",
      savedAt: new Date(2026, 11, 15, 9, 5),
      canChooseFolder: false,
    });
    expect(document.querySelector("#drive-folder-name")!.textContent).toBe("Essays");
    expect(shown("#drive-open")).toBe(true);
    expect(document.querySelector("#drive-open")!.getAttribute("href")).toBe("https://drive.google.com/drive/folders/PICKED");
    expect(shown("#drive-change")).toBe(false);
    expect(document.querySelector("#drive-saved")!.textContent).toMatch(/^This draft was saved here at 9:05/);
  });

  it("shows the card on hover and focus, and Esc closes it", () => {
    const b = bar();
    b.setDrive(state);
    const group = document.querySelector<HTMLElement>("#drive-group")!;
    expect(shown("#drive-preview")).toBe(false);
    group.dispatchEvent(new MouseEvent("mouseenter"));
    expect(shown("#drive-preview")).toBe(true);
    group.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(shown("#drive-preview")).toBe(false);
    group.querySelector("button")!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(shown("#drive-preview")).toBe(true);
  });

  it("keeps a message with a link until the next one", () => {
    vi.useFakeTimers();
    const b = bar();
    b.message("Saved ✓", "ok", { sticky: true });
    vi.advanceTimersByTime(MESSAGE_MS + 1000);
    expect(document.querySelector("#export-msg")!.textContent).toBe("Saved ✓");
    b.message("Copied ✓", "ok");
    vi.advanceTimersByTime(MESSAGE_MS + 1000);
    expect(document.querySelector("#export-msg")!.textContent).toBe("");
    vi.useRealTimers();
  });
});
