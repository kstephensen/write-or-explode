import { describe, expect, it } from "vitest";
import { isMac, isMod, keyLabel } from "../src/commandBar";

describe("command bar keys", () => {
  it("labels shortcuts for the platform", () => {
    if (isMac) {
      expect(keyLabel("mod S")).toBe("⌘S");
      expect(keyLabel("alt shift S")).toBe("⌥⇧S");
      expect(keyLabel("mod Enter")).toBe("⌘↵");
    } else {
      expect(keyLabel("mod S")).toBe("Ctrl+S");
      expect(keyLabel("alt shift S")).toBe("Alt+Shift+S");
      expect(keyLabel("mod Enter")).toBe("Ctrl+Enter");
    }
    expect(keyLabel("Esc")).toBe("Esc");
  });

  it("treats Cmd or Ctrl as the modifier", () => {
    expect(isMod(new KeyboardEvent("keydown", { metaKey: true }))).toBe(true);
    expect(isMod(new KeyboardEvent("keydown", { ctrlKey: true }))).toBe(true);
    expect(isMod(new KeyboardEvent("keydown", { altKey: true }))).toBe(false);
  });
});
