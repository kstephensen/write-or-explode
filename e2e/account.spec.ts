import { expect, test, type Page, type Request } from "@playwright/test";
import { editor, open } from "./helpers";

// Google and the API are both stubbed: these tests never call Google or a real Worker.

const GIS = "https://accounts.google.com/gsi/client";

/** A stand-in for Google's library: the code client's "popup" answers at once with a code. */
const GIS_STUB = `
  window.google = { accounts: { oauth2: {
    initCodeClient(cfg) {
      window.__codeConfig = { client_id: cfg.client_id, scope: cfg.scope, ux_mode: cfg.ux_mode };
      return { requestCode() { setTimeout(() => cfg.callback({ code: "stub-code" }), 0); } };
    },
  } } };
`;

const ADA = { name: "Ada Lovelace", email: "ada@example.com", picture: null, tag: "0123456789abcdef" };

interface Api {
  me?: { status: number; body?: unknown } | "abort";
  session?: { status: number; body?: unknown };
  gis?: "ok" | "abort";
}

/** Stub Google and /api, and record what the page sends. */
function stub(api: Api) {
  const sent: Request[] = [];
  let gisRequests = 0;
  const json = (status: number, body?: unknown) => ({
    status,
    contentType: "application/json",
    body: body === undefined ? "" : JSON.stringify(body),
  });
  const setup = async (page: Page) => {
    await page.route(GIS, (route) => {
      gisRequests++;
      return api.gis === "abort" ? route.abort() : route.fulfill({ contentType: "text/javascript", body: GIS_STUB });
    });
    await page.route("**/api/**", (route) => {
      const req = route.request();
      sent.push(req);
      const path = new URL(req.url()).pathname;
      if (path === "/api/me" && req.method() === "GET") {
        if (api.me === "abort") return route.abort();
        const me = api.me ?? { status: 401, body: { error: "signed_out" } };
        return route.fulfill(json(me.status, me.body));
      }
      if (path === "/api/session" && req.method() === "POST") {
        const s = api.session ?? { status: 200, body: { user: ADA } };
        return route.fulfill(json(s.status, s.body));
      }
      if (path === "/api/session" && req.method() === "DELETE") return route.fulfill({ status: 204 });
      if (path === "/api/me" && req.method() === "DELETE") return route.fulfill({ status: 204 });
      return route.fulfill(json(404, { error: "not_found" }));
    });
  };
  return { setup, sent, gisRequests: () => gisRequests };
}

const account = (page: Page) => page.locator("#account");

test("signed out: a plain Sign in opens Google, and the bar shows your name", async ({ page }) => {
  const api = stub({});
  await open(page, { beforeLoad: api.setup });
  const button = account(page).getByRole("button", { name: "Sign in", exact: true });
  await expect(button).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(api.gisRequests()).toBe(0); // nothing from Google until you reach for it

  await button.hover();
  await expect.poll(() => api.gisRequests()).toBe(1);
  await button.click();
  await expect(account(page).getByRole("button", { name: /Ada/ })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __codeConfig: unknown }).__codeConfig)).toEqual({
    client_id: expect.stringContaining(".apps.googleusercontent.com"),
    scope: "openid email profile",
    ux_mode: "popup",
  });
  const post = api.sent.find((r) => r.method() === "POST")!;
  expect(new URL(post.url()).pathname).toBe("/api/session");
  expect(post.headers()["content-type"]).toBe("application/json");
  expect(post.headers()["x-requested-with"]).toBe("XMLHttpRequest");
  expect(post.postDataJSON()).toEqual({ code: "stub-code" });
});

test("if Google can't be reached, Sign in says so", async ({ page }) => {
  await open(page, { beforeLoad: stub({ gis: "abort" }).setup });
  await account(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(account(page).getByText("Couldn't reach Google. Try again.")).toBeVisible();
  await expect(account(page).getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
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

test("a failed sign-in says so and offers the button again", async ({ page }) => {
  await open(page, { beforeLoad: stub({ session: { status: 401, body: { error: "invalid_token" } } }).setup });
  await account(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(account(page).getByText("Couldn't sign in. Try again.")).toBeVisible();
  await expect(account(page).getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
});

for (const [name, api] of [
  ["the API is missing", { me: { status: 404, body: { error: "not_found" } } }],
  ["the API can't be reached", { me: "abort" }],
] as [string, Api][]) {
  test(`no account spot when ${name}, and writing works as usual`, async ({ page }) => {
    await open(page, { beforeLoad: stub(api).setup });
    await expect(page.getByRole("button", { name: "Start writing" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(account(page)).toBeHidden();
    await page.getByRole("button", { name: "Start writing" }).click();
    await expect(editor(page)).toBeVisible();
  });
}

test("Enter on the account button still starts writing, and the spot is gone while writing", async ({ page }) => {
  await open(page, { beforeLoad: stub({ me: { status: 200, body: { user: ADA } } }).setup });
  await account(page).getByRole("button", { name: /Ada/ }).focus();
  await page.keyboard.press("Enter");
  await expect(editor(page)).toBeVisible();
  await expect(account(page)).toBeHidden();
});
