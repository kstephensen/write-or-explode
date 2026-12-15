import { describe, expect, it } from "vitest";
import { KEYS, SESSION_KEYS } from "../src/lib/keys";

describe("storage keys", () => {
  const local = Object.values(KEYS);
  const session = Object.values(SESSION_KEYS);

  it("are all different, across localStorage and sessionStorage", () => {
    const all = [...local, ...session];
    expect(new Set(all).size).toBe(all.length);
  });

  it("all start with woe.", () => {
    for (const key of [...local, ...session]) expect(key).toMatch(/^woe\.[A-Za-z]+$/);
  });
});
