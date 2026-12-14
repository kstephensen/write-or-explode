import { expect, test, type Page } from "@playwright/test";
import { editor, open, start, words } from "./helpers";

const DRAFT = words(50);

/** Fake Google Identity Services. window.__gisMode picks the outcome. */
const FAKE_GIS = `
  window.__gisConfigs = [];
  window.google = { accounts: { oauth2: {
    initTokenClient(config) {
      window.__gisConfigs.push({ client_id: config.client_id, scope: config.scope });
      return { requestAccessToken() {
        const mode = window.__gisMode || "grant";
        setTimeout(() => {
          if (mode === "closed") config.error_callback({ type: "popup_closed" });
          else if (mode === "deny") config.callback({ error: "access_denied" });
          else config.callback({ access_token: "fake-token", expires_in: 3599, scope: config.scope });
        }, 10);
      } };
    },
    hasGrantedAllScopes(resp, ...scopes) { return scopes.every((s) => (resp.scope || "").split(" ").includes(s)); },
  } } };
`;

interface Captured {
  method: string;
  url: string;
  body: string;
  auth: string | null;
}

async function mockGoogle(page: Page, opts: { uploadStatus?: number } = {}) {
  const requests: Captured[] = [];
  await page.route("https://accounts.google.com/gsi/client", (r) =>
    r.fulfill({ contentType: "text/javascript", body: FAKE_GIS }),
  );
  await page.route("https://www.googleapis.com/**", async (route) => {
    const req = route.request();
    requests.push({ method: req.method(), url: req.url(), body: req.postData() ?? "", auth: await req.headerValue("authorization") });
    const url = new URL(req.url());
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body), headers: { "access-control-allow-origin": "*" } });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (url.pathname === "/drive/v3/files" && req.method() === "GET") return json(200, { files: [] });
    if (url.pathname === "/drive/v3/files" && req.method() === "POST") return json(200, { id: "FOLDER1" });
    if (url.pathname.startsWith("/drive/v3/files/")) return json(200, { id: "FOLDER1", trashed: false });
    if (url.pathname === "/upload/drive/v3/files") {
      if (opts.uploadStatus && opts.uploadStatus !== 200) return json(opts.uploadStatus, { error: { message: "boom" } });
      return json(200, { id: "DOC1", webViewLink: "https://docs.google.com/document/d/DOC1/edit" });
    }
    return json(404, {});
  });
  return requests;
}

async function win(page: Page) {
  await open(page, { goalType: "words", amount: 50, grace: 15, title: "Drive Test" });
  await start(page);
  await editor(page).pressSequentially(DRAFT);
  await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
}

test("save creates a Google Doc in Write or Explode Drafts with only drive.file", async ({ page }) => {
  const requests = await mockGoogle(page);
  await win(page);
  await page.getByRole("button", { name: "Save to Google Drive" }).click();
  const link = page.getByRole("link", { name: "Open in Google Docs" });
  await expect(link).toHaveAttribute("href", "https://docs.google.com/document/d/DOC1/edit");

  const configs = await page.evaluate(() => (window as unknown as { __gisConfigs: unknown[] }).__gisConfigs);
  expect(configs).toEqual([{ client_id: "test-client.apps.googleusercontent.com", scope: "https://www.googleapis.com/auth/drive.file" }]);

  const api = requests.filter((r) => r.method !== "OPTIONS");
  expect(api.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
    "GET /drive/v3/files",
    "POST /drive/v3/files",
    "POST /upload/drive/v3/files",
  ]);
  expect(api.every((r) => r.auth === "Bearer fake-token")).toBe(true);
  expect(new URL(api[0].url).searchParams.get("q")).toContain("name = 'Write or Explode Drafts'");
  const upload = api[2];
  expect(upload.url).toContain("uploadType=multipart");
  expect(upload.url).toContain("fields=id,webViewLink");
  expect(upload.body).toContain('"mimeType":"application/vnd.google-apps.document"');
  expect(upload.body).toContain('"parents":["FOLDER1"]');
  expect(upload.body).toMatch(/"name":"\d{4}-\d{2}-\d{2} — Drive Test"/);
  expect(upload.body).toContain("Content-Type: text/plain; charset=UTF-8\r\n\r\n" + DRAFT);

  // Saved = exported: no stored draft, no leave prompt.
  expect(await page.evaluate(() => localStorage.getItem("woe.completedDraft"))).toBeNull();
  // Folder ID is cached; the second save reuses it.
  expect(await page.evaluate(() => localStorage.getItem("woe.driveFolderId"))).toBe('"FOLDER1"');
});

test("upload failure keeps the draft and Copy/Download still work", async ({ page }) => {
  await mockGoogle(page, { uploadStatus: 500 });
  await win(page);
  await page.getByRole("button", { name: "Save to Google Drive" }).click();
  await expect(page.locator("#export-msg")).toHaveClass(/error/);
  await expect(page.locator("#export-msg")).toContainText("Your draft is still here");
  await expect(page.locator("#final")).toHaveValue(DRAFT);
  expect(await page.evaluate(() => localStorage.getItem("woe.completedDraft"))).toContain("w49");
  await expect(page.getByRole("button", { name: "Save to Google Drive" })).toBeEnabled();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download .md" }).click()]);
  expect(dl.suggestedFilename()).toMatch(/drive-test\.md$/);
});

for (const mode of ["deny", "closed"] as const) {
  test(`auth ${mode} shows an error and keeps the draft`, async ({ page }) => {
    const requests = await mockGoogle(page);
    await win(page);
    await page.evaluate((m) => ((window as unknown as { __gisMode: string }).__gisMode = m), mode);
    await page.getByRole("button", { name: "Save to Google Drive" }).click();
    await expect(page.locator("#export-msg")).toHaveClass(/error/);
    await expect(page.locator("#final")).toHaveValue(DRAFT);
    expect(requests).toHaveLength(0);
  });
}

test("Google sign-in script blocked shows an error", async ({ page }) => {
  await page.route("https://accounts.google.com/gsi/client", (r) => r.abort());
  await win(page);
  await page.getByRole("button", { name: "Save to Google Drive" }).click();
  await expect(page.locator("#export-msg")).toContainText("Couldn’t load Google sign-in");
  await expect(page.locator("#final")).toHaveValue(DRAFT);
});
