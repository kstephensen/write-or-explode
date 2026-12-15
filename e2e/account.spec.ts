import { expect, test, type Page } from "@playwright/test";
import { ADA, stub, type Api } from "./api";
import { editor, expectHome, open } from "./helpers";

// Google and the API are both stubbed (e2e/api.ts): these tests never call Google or a real Worker.

const account = (page: Page) => page.locator("#account");

test("signed out: Sign in is a full-page trip to Google and back, and the bar shows your name", async ({ page }) => {
  const api = stub({});
  await open(page, { beforeLoad: api.setup }, "?fullscreen=1");
  const button = account(page).getByRole("button", { name: "Sign in", exact: true });
  await expect(button).toBeVisible();
  await button.hover();
  await button.click();
  await expect(account(page).getByRole("button", { name: /Ada/ })).toBeVisible();
  const [start] = api.authStarts();
  expect(start.searchParams.get("return")).toBe(new URL(page.url()).origin);
  expect(start.searchParams.has("drive")).toBe(false);
  expect(api.googleRequests()).toBe(0); // nothing from Google in the page: the Worker sends you there
});

for (const [auth, text] of [
  ["failed", "Couldn't sign in. Try again."],
  ["unverified", "That Google account's email isn't verified."],
  ["unavailable", "Couldn't reach Google. Try again."],
] as const) {
  test(`back from Google with auth=${auth}, it says so once and cleans the URL`, async ({ page }) => {
    await open(page, { beforeLoad: stub({}).setup }, `?fullscreen=1&auth=${auth}`);
    await expect(account(page).getByText(text)).toBeVisible();
    await expect(account(page).getByRole("button", { name: "Sign in", exact: true })).toBeEnabled();
    expect(new URL(page.url()).search).toBe("?fullscreen=1");
    await page.reload();
    await expect(account(page).getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(account(page).getByText(text)).toBeHidden();
  });
}

test("cancelling on Google's screen just brings Sign in back", async ({ page }) => {
  const api = stub({ authReturn: () => "auth=denied" });
  await open(page, { beforeLoad: api.setup });
  await account(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await expect.poll(() => api.authStarts().length).toBe(1);
  await expect(account(page).getByRole("button", { name: "Sign in", exact: true })).toBeEnabled();
  await expect(account(page).locator(".account-error")).toHaveCount(0);
  expect(new URL(page.url()).search).toBe("");
});

test("Disconnect Google Drive is in the menu while Drive is connected", async ({ page }) => {
  const api = stub({ me: { status: 200, body: { user: ADA } } });
  await open(page, { beforeLoad: api.setup });
  await account(page).getByRole("button", { name: /Ada/ }).click();
  await account(page).getByRole("button", { name: "Disconnect Google Drive" }).click();
  await expect(account(page).getByText("Google Drive disconnected.")).toBeVisible();
  await expect(account(page).getByRole("button", { name: "Disconnect Google Drive" })).toHaveCount(0);
  expect(api.sent.some((r) => r.method() === "DELETE" && new URL(r.url()).pathname === "/api/drive")).toBe(true);
});

test("signed in: the menu signs out", async ({ page }) => {
  const api = stub({ me: { status: 200, body: { user: ADA } } });
  await open(page, { beforeLoad: api.setup });
  await account(page).getByRole("button", { name: /Ada/ }).click();
  await expect(account(page).getByText("Signed in as ada@example.com")).toBeVisible();
  expect(api.gisRequests()).toBe(0); // signed-in people never load Google's library

  await account(page).getByRole("button", { name: "Sign out" }).click();
  await expect(account(page).getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  expect(api.sent.some((r) => r.method() === "DELETE" && r.url().endsWith("/api/session"))).toBe(true);
});

test("delete account asks first; Cancel keeps it, Delete removes it", async ({ page }) => {
  const api = stub({ me: { status: 200, body: { user: ADA } } });
  await open(page, { beforeLoad: api.setup });
  await account(page).getByRole("button", { name: /Ada/ }).click();
  await account(page).getByRole("button", { name: "Delete account…" }).click();
  await expect(account(page).getByText("Delete your account?")).toBeVisible();
  await expect(account(page).getByText("Drafts and stats on this device stay.")).toBeVisible();

  await account(page).getByRole("button", { name: "Cancel" }).click();
  await expect(account(page).getByRole("button", { name: "Sign out" })).toBeVisible();
  expect(api.sent.some((r) => r.method() === "DELETE")).toBe(false);

  await account(page).getByRole("button", { name: "Delete account…" }).click();
  await account(page).getByRole("button", { name: "Delete account", exact: true }).click();
  await expect(account(page)).toHaveText("Account deleted.");
  expect(api.sent.some((r) => r.method() === "DELETE" && r.url().endsWith("/api/me"))).toBe(true);
  await page.clock.runFor(3000);
  await expect(account(page).getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
});

test("Esc or a click outside closes the menu", async ({ page }) => {
  await open(page, { beforeLoad: stub({ me: { status: 200, body: { user: ADA } } }).setup });
  const toggle = account(page).getByRole("button", { name: /Ada/ });
  await toggle.click();
  await expect(account(page).getByRole("button", { name: "Sign out" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(account(page).getByRole("button", { name: "Sign out" })).toBeHidden();
  await expect(toggle).toBeFocused();

  await toggle.click();
  await page.locator("h1").click();
  await expect(account(page).getByRole("button", { name: "Sign out" })).toBeHidden();
});

for (const [name, api] of [
  ["the API is missing", { me: { status: 404, body: { error: "not_found" } } }],
  ["the API can't be reached", { me: "abort" }],
] as [string, Api][]) {
  test(`no account spot when ${name}, and writing works as usual`, async ({ page }) => {
    await open(page, { beforeLoad: stub(api).setup });
    await expectHome(page);
    await page.waitForLoadState("networkidle");
    await expect(account(page)).toBeHidden();
    await page.keyboard.type("Hi");
    await expect(page.locator("#screen-writing")).toHaveAttribute("data-phase", "writing");
  });
}

test("a letter typed on the account button starts writing, and the spot is gone while writing", async ({ page }) => {
  await open(page, { beforeLoad: stub({ me: { status: 200, body: { user: ADA } } }).setup });
  await account(page).getByRole("button", { name: /Ada/ }).focus();
  await page.keyboard.type("T");
  await expect(editor(page)).toHaveText("T");
  await expect(account(page)).toBeHidden();
});

test("the account sits bottom-right on the Done screen too, and comes home with New draft", async ({ page }) => {
  await open(page, { goalType: "words", amount: 50, grace: 15, beforeLoad: stub({ me: { status: 200, body: { user: ADA } } }).setup });
  await expect(page.locator(".setup-bar").locator("#account")).toBeVisible();
  await page.keyboard.type(Array.from({ length: 50 }, (_, i) => `w${i}`).join(" "));
  await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
  const doneBar = page.locator("#command-bar");
  await expect(doneBar.locator("#account").getByRole("button", { name: /Ada/ })).toBeVisible();
  await page.locator('[data-cmd="download"]').click();
  await page.locator('[data-cmd="new"]').click();
  await expectHome(page);
  await expect(page.locator(".setup-bar").locator("#account").getByRole("button", { name: /Ada/ })).toBeVisible();
});
