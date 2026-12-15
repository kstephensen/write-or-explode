import { expect, test, type Page } from "@playwright/test";
import type { RunWire } from "../shared/runs";
import { ADA, stub } from "./api";
import { editor, open, start, words } from "./helpers";

// Stats sync against a stubbed /api (e2e/api.ts): no real Worker, no Google.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SIGNED_IN = { status: 200, body: { user: ADA } };
const SIGNED_OUT = { status: 401, body: { error: "signed_out" } };

function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A won run at noon local time, `daysAgo` days ago. */
function serverRun(n: number, daysAgo: number): RunWire {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 12);
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    date: d.toISOString(),
    localDate: localDay(d),
    goalType: "words",
    goalAmount: 100,
    words: 200,
    won: true,
  };
}

async function winWordsGoal(page: Page) {
  await start(page);
  await editor(page).pressSequentially(words(50));
  await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
}

test("signed in, the start page counts runs from other devices", async ({ page }) => {
  const api = stub({ me: SIGNED_IN, runs: { stored: [serverRun(1, 0), serverRun(2, 1), serverRun(3, 2)] } });
  await open(page, { beforeLoad: api.setup });
  await expect(page.locator("#stats")).toContainText("3 day streak");
  await account(page).getByRole("button", { name: /Ada/ }).click();
  await expect(account(page).getByText("Stats synced")).toBeVisible();
});

test("a finished run uploads in the background without holding up the Done screen", async ({ page }) => {
  let release!: () => void;
  const api = stub({ me: SIGNED_IN, runs: { holdPost: new Promise<void>((r) => (release = r)) } });
  await open(page, { goalType: "words", amount: 50, grace: 15, beforeLoad: api.setup });
  await expect(account(page).getByRole("button", { name: /Ada/ })).toBeVisible();
  await winWordsGoal(page);
  // The upload is still waiting for the server, and the Done screen is already up.
  await expect.poll(() => api.posted().length).toBe(1);
  const [run] = api.posted()[0];
  expect(run).toMatchObject({ goalType: "words", goalAmount: 50, words: 50, won: true, localDate: localDay(new Date()) });
  expect(run.id).toMatch(UUID);
  expect(Object.keys(run).sort()).toEqual(["date", "goalAmount", "goalType", "id", "localDate", "won", "words"]);
  release();
  await expect.poll(() => api.stored.length).toBe(1);
});

test("an upload that fails is sent again, with the same id, on the next load", async ({ page }) => {
  const api = stub({ me: SIGNED_IN, runs: { post: [{ status: 500, body: { error: "internal" } }] } });
  await open(page, { goalType: "words", amount: 50, grace: 15, beforeLoad: api.setup });
  await expect(account(page).getByRole("button", { name: /Ada/ })).toBeVisible();
  await winWordsGoal(page);
  await expect.poll(() => api.posted().length).toBe(1);
  expect(api.stored).toHaveLength(0);

  await page.reload();
  await expect.poll(() => api.posted().length).toBe(2);
  expect(api.posted()[1].map((r) => r.id)).toEqual(api.posted()[0].map((r) => r.id));
  expect(api.stored).toHaveLength(1);
});

test("signing in adds this device's stats to the account, once", async ({ page }) => {
  const api = stub({ me: [SIGNED_OUT, SIGNED_IN], runs: {} });
  const now = new Date();
  const old = [
    { date: new Date(now.getTime() - 86_400_000).toISOString(), goalType: "words", goalAmount: 100, words: 150, won: true },
    { date: now.toISOString(), goalType: "minutes", goalAmount: 15, words: 300, won: false },
  ];
  await open(page, {
    beforeLoad: async (p) => {
      await p.addInitScript((h) => {
        if (!sessionStorage.getItem("seededHistory")) {
          localStorage.setItem("woe.history", JSON.stringify(h)); // saved before records had ids
          sessionStorage.setItem("seededHistory", "1");
        }
      }, old);
      await api.setup(p);
    },
  });
  await expect(page.locator("#stats")).toContainText("1 day streak");
  await account(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await expect.poll(() => api.posted().length).toBe(1);
  const sent = api.posted()[0];
  expect(sent).toHaveLength(2);
  expect(sent.every((r) => UUID.test(r.id))).toBe(true);
  expect(sent.map((r) => r.words)).toEqual([150, 300]);

  await page.reload();
  await expect(account(page).getByRole("button", { name: /Ada/ })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#stats")).toContainText("1 day streak");
  expect(api.posted()).toHaveLength(1);
});

test("a session that ended mid-sync shows the sign-in button again", async ({ page }) => {
  const api = stub({ me: [SIGNED_IN, SIGNED_OUT], runs: { get: [SIGNED_OUT] } });
  await open(page, { beforeLoad: api.setup });
  await expect(account(page).getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
});

test("signed out, nothing is synced", async ({ page }) => {
  const api = stub({ me: SIGNED_OUT, runs: {} });
  await open(page, { goalType: "words", amount: 50, grace: 15, beforeLoad: api.setup });
  await expect(account(page).getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await winWordsGoal(page);
  await page.waitForLoadState("networkidle");
  expect(api.sent.some((r) => new URL(r.url()).pathname === "/api/runs")).toBe(false);
});

const account = (page: Page) => page.locator("#account");
