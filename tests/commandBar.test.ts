import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CommandBar, isMac, isMod, keyLabel, MESSAGE_MS } from "../src/commandBar";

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
  const state = { available: true, canChooseFolder: true, folderName: "Write or Explode", busy: false };

  it("is hidden, with the card's Drive row, where Drive can't work", () => {
    bar().setDrive({ ...state, available: false });
    expect(shown("#drive-group")).toBe(false);
    expect(shown("#drive-new")).toBe(false);
    expect(document.querySelector("#confirm-why")!.textContent).toBe("This one hasn’t been copied or downloaded yet.");
  });

  it("shows the folder it saves to, and hides Choose folder without a Picker key", () => {
    const b = bar();
    b.setDrive({ ...state, folderName: "Essays" });
    expect(shown("#drive-group")).toBe(true);
    expect(shown("#drive-new")).toBe(true);
    expect(shown("#drive-folder")).toBe(true);
    expect(document.querySelector("#drive-folder")!.textContent).toBe("to Essays");
    expect(document.querySelector("#drive-folder")!.getAttribute("aria-label")).toBe("Choose a Drive folder (now: Essays)");
    expect(document.querySelector("#confirm-why")!.textContent).toContain("saved to Drive");

    b.setDrive({ ...state, canChooseFolder: false });
    expect(shown("#drive-group")).toBe(true);
    expect(shown("#drive-folder")).toBe(false);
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
