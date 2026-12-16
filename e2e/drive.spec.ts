import { readFile } from "node:fs/promises";
import { ADA, stub } from "./api";
import { cmd, expectHome, expectText } from "./helpers";
import { expect, test, type Page } from "./test";

/**
 * Save to Drive against fake Google scripts and a fake Drive API. Every
 * Google host is routed here (and blocked by default in ./test), so these
 * tests never reach Google.
 */

const DRAFT = "The fog came off the water like smoke.\nWe walked to the harbor.";
const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`;

/** Fake Google Identity Services. window.__gisMode picks the outcome; window.__gisRequests counts popups. */
const FAKE_GIS = `
  window.__gisRequests = 0;
  window.__gisConfigs = [];
  window.google = Object.assign(window.google || {}, { accounts: { oauth2: {
    initTokenClient(config) {
      window.__gisConfigs.push({ client_id: config.client_id, scope: config.scope });
      return { requestAccessToken() {
        window.__gisRequests++;
        const mode = window.__gisMode || "grant";
        setTimeout(() => {
          if (mode === "closed") config.error_callback({ type: "popup_closed" });
          else if (mode === "blocked") config.error_callback({ type: "popup_failed_to_open" });
          else if (mode === "deny") config.callback({ error: "access_denied" });
          else config.callback({ access_token: "fake-token-" + window.__gisRequests, expires_in: 3599, scope: config.scope });
        }, 10);
      } };
    },
    hasGrantedAllScopes(resp, ...scopes) { return scopes.every((s) => (resp.scope || "").split(" ").includes(s)); },
  } } });
`;

/** Fake api.js with the Picker. window.__pickerResult is what the user "picks". */
const FAKE_GAPI = `
  window.__pickerCalls = [];
  window.gapi = { load(name, cfg) { setTimeout(() => (typeof cfg === "function" ? cfg : cfg.callback)(), 0); } };
  window.google = window.google || {};
  window.google.picker = {
    ViewId: { DOCS: "docs" },
    DocsViewMode: { LIST: "list" },
    Action: { PICKED: "picked", CANCEL: "cancel" },
    DocsView: function (id) {
      window.__pickerCalls.push(["DocsView", id]);
      const v = {};
      for (const m of ["setSelectFolderEnabled", "setIncludeFolders", "setMimeTypes", "setParent", "setMode"]) v[m] = (x) => (window.__pickerCalls.push([m, x]), v);
      return v;
    },
    PickerBuilder: function () {
      const b = {};
      let cb = () => {};
      for (const m of ["addView", "setOAuthToken", "setDeveloperKey", "setAppId", "setTitle"]) b[m] = (x) => (window.__pickerCalls.push([m, m === "addView" ? "view" : x]), b);
      b.setCallback = (f) => ((cb = f), b);
      b.build = () => ({ setVisible() { setTimeout(() => cb(window.__pickerResult || { action: "cancel" }), 10); }, dispose() {} });
      return b;
    },
  };
`;

interface Captured {
  method: string;
  path: string;
  url: string;
  body: string;
  auth: string | null;
}

type Reply = { status: number; body?: unknown };

/** Route Google's scripts to fakes and fake the Drive API. `upload` can fail uploads per parent folder, `move` can fail moves. */
async function mockGoogle(page: Page, opts: { upload?: (parent: string) => Reply | undefined; move?: () => Reply | undefined } = {}) {
  const requests: Captured[] = [];
  let appFolder = false;
  await page.route("https://accounts.google.com/gsi/client", (r) => r.fulfill({ contentType: "text/javascript", body: FAKE_GIS }));
  await page.route("https://apis.google.com/js/api.js", (r) => r.fulfill({ contentType: "text/javascript", body: FAKE_GAPI }));
  await page.route("https://www.googleapis.com/**", async (route) => {
    const req = route.request();
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    requests.push({ method: req.method(), path: url.pathname, url: req.url(), body: req.postData() ?? "", auth: await req.headerValue("authorization") });
    const json = (status: number, body: unknown = {}) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body), headers: cors });
    if (url.pathname === "/drive/v3/files" && req.method() === "GET") return json(200, { files: appFolder ? [{ id: "APP" }] : [] });
    if (url.pathname === "/drive/v3/files" && req.method() === "POST") {
      appFolder = true;
      return json(200, { id: "APP" });
    }
    if (url.pathname === "/drive/v3/files/APP") return json(200, { id: "APP", trashed: false });
    if (url.pathname === "/drive/v3/files/FILE1" && req.method() === "PATCH") {
      const fail = opts.move?.();
      return fail ? json(fail.status, fail.body) : json(200, { id: "FILE1", name: "moved" });
    }
    if (url.pathname === "/upload/drive/v3/files") {
      const meta = JSON.parse((req.postData() ?? "").split("\r\n")[3]) as { name: string; parents: string[] };
      const fail = opts.upload?.(meta.parents[0]);
      if (fail) return json(fail.status, fail.body);
      return json(200, { id: "FILE1", name: meta.name });
    }
    return json(404, { error: { code: 404, errors: [{ reason: "notFound" }] } });
  });
  return requests;
}

/** The Done screen with a finished, unexported draft titled "Drive Test". */
async function openWithDraft(page: Page, extra: Record<string, string> = {}): Promise<void> {
  await page.addInitScript(
    ({ text, extra }) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.clear();
        localStorage.setItem(
          "woe.completedDraft",
          JSON.stringify({ text, title: "Drive Test", completedAt: "2026-12-14T10:00:00.000Z", elapsedMs: 60_000 }),
        );
        for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
        sessionStorage.setItem("seeded", "1");
      }
    },
    { text: DRAFT, extra },
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
}

const msg = (page: Page) => page.locator("#export-msg");
const uploads = (reqs: Captured[]) => reqs.filter((r) => r.path === "/upload/drive/v3/files");
const metadata = (r: Captured) => JSON.parse(r.body.split("\r\n")[3]) as { name: string; mimeType: string; parents: string[] };
/** The file part of a multipart upload body. */
const media = (r: Captured) => r.body.split("\r\n\r\n").slice(2).join("\r\n\r\n").replace(/\r\n--[^\r\n]+--\r\n$/, "");
const gis = (page: Page) => page.evaluate(() => (window as unknown as { __gisRequests: number }).__gisRequests);
const setWin = (page: Page, key: string, value: unknown) =>
  page.evaluate(([k, v]) => ((window as unknown as Record<string, unknown>)[k as string] = v), [key, value] as const);
const storedDraft = (page: Page) => page.evaluate(() => localStorage.getItem("woe.completedDraft"));
const chosenFolder = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("woe.driveFolder") ?? "null") as unknown);
/** Hover Save to Drive to show its card: where it saves, Open and Change. */
const showCard = async (page: Page) => {
  await cmd(page, "drive").hover();
  await expect(page.locator("#drive-preview")).toBeVisible();
};
const openFolder = (page: Page) => page.locator("#drive-open");
const changeFolder = async (page: Page) => {
  await showCard(page);
  await page.locator("#drive-change").click();
};
const savedNote = (page: Page) => page.locator("#drive-saved");
const pick = (page: Page, id: string, name: string) => setWin(page, "__pickerResult", { action: "picked", docs: [{ id, name }] });

test("Save to Drive makes a Google Doc from the Markdown Download makes, in a Write or Explode folder", async ({ page }) => {
  const requests = await mockGoogle(page);
  await openWithDraft(page);
  await expect(page.locator("#drive-group > button")).toHaveCount(1);
  await showCard(page);
  await expect(page.locator("#drive-preview .pop-head")).toHaveText("Saves to");
  await expect(page.locator("#drive-folder-name")).toHaveText("Write or Explode");
  await expect(openFolder(page)).toBeHidden(); // not made yet
  await expect(savedNote(page)).toHaveText("Not saved there yet.");

  await cmd(page, "drive").click();
  await expect(msg(page)).toHaveText("Saved to 📁 Write or Explode ✓");
  await expect(openFolder(page)).toHaveAttribute("href", folderUrl("APP"));
  await expect(openFolder(page)).toHaveAttribute("target", "_blank");
  await expect(savedNote(page)).toContainText("This draft was saved here at");

  const configs = await page.evaluate(() => (window as unknown as { __gisConfigs: unknown[] }).__gisConfigs);
  expect(configs).toEqual([
    { client_id: "82995712065-vfslb7vdut9n4lr4l8sn89lanpbnbaci.apps.googleusercontent.com", scope: "https://www.googleapis.com/auth/drive.file" },
  ]);
  expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual(["GET /drive/v3/files", "POST /drive/v3/files", "POST /upload/drive/v3/files"]);
  expect(requests.every((r) => r.auth === "Bearer fake-token-1")).toBe(true);
  expect(JSON.parse(requests[1].body)).toMatchObject({ name: "Write or Explode", appProperties: { woe: "drafts" } });

  const up = uploads(requests)[0];
  expect(up.url).toContain("uploadType=multipart");
  expect(metadata(up)).toMatchObject({ mimeType: "application/vnd.google-apps.document", parents: ["APP"] });
  expect(metadata(up).name).toMatch(/^\d{4}-\d{2}-\d{2} Drive Test$/);
  expect(up.body).toContain("Content-Type: text/markdown; charset=UTF-8");

  // Made from the same Markdown Download makes.
  const dl = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+s");
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/drive-test\.md$/);
  expect(media(up)).toBe(await readFile((await file.path())!, "utf8"));

  // Saved counts as exported.
  expect(await storedDraft(page)).toBeNull();
});

test("the message fades, the card still links the folder, and saving again needs no new sign-in", async ({ page }) => {
  await page.clock.install();
  const requests = await mockGoogle(page);
  await openWithDraft(page);
  await page.keyboard.press("ControlOrMeta+Shift+S");
  await expect(msg(page)).toHaveText("Saved to 📁 Write or Explode ✓");
  await page.clock.runFor(10_000);
  await expect(msg(page)).toHaveText("");
  await showCard(page);
  await expect(openFolder(page)).toHaveAttribute("href", folderUrl("APP"));

  await page.locator("#final").press("End");
  await page.keyboard.type(" More.");
  expect(await storedDraft(page)).not.toBeNull(); // edited: unexported again

  await page.keyboard.press("ControlOrMeta+Shift+S");
  await expect(msg(page)).toContainText("Saved to 📁 Write or Explode ✓");
  expect(await gis(page)).toBe(1);
  expect(requests.map((r) => `${r.method} ${r.path}`).slice(3)).toEqual(["GET /drive/v3/files/APP", "POST /upload/drive/v3/files"]);
});

test(".txt for Download doesn't change Drive: it's still a Google Doc", async ({ page }) => {
  const requests = await mockGoogle(page);
  await openWithDraft(page);
  await cmd(page, "download").hover(); // the format card
  await cmd(page, "format-txt").click();
  await cmd(page, "drive").click();
  await expect(msg(page)).toContainText("Saved");
  const meta = metadata(uploads(requests)[0]);
  expect(meta.name).toMatch(/^\d{4}-\d{2}-\d{2} Drive Test$/);
  expect(meta.mimeType).toBe("application/vnd.google-apps.document");
  expect(media(uploads(requests)[0])).toBe(`# Drive Test\n\n${DRAFT.replace("\n", "\n\n")}\n`);
});

test("Change folder moves the saved file to a picked folder, and later saves go there", async ({ page }) => {
  const requests = await mockGoogle(page);
  await openWithDraft(page);
  await cmd(page, "drive").click();
  await expect(msg(page)).toHaveText("Saved to 📁 Write or Explode ✓");

  await pick(page, "PICKED", "Essays");
  await changeFolder(page);
  await expect(msg(page)).toHaveText("Moved to 📁 Essays ✓ New saves go here too.");
  await expect(page.locator("#final")).toBeFocused();
  await showCard(page);
  await expect(page.locator("#drive-folder-name")).toHaveText("Essays");
  await expect(openFolder(page)).toHaveAttribute("href", folderUrl("PICKED"));
  await expect(savedNote(page)).toContainText("This draft was saved here at");

  const calls = await page.evaluate(() => (window as unknown as { __pickerCalls: unknown[] }).__pickerCalls);
  expect(calls).toEqual(
    expect.arrayContaining([
      ["DocsView", "docs"],
      ["setParent", "root"],
      ["setMode", "list"],
      ["setSelectFolderEnabled", true],
      ["setMimeTypes", "application/vnd.google-apps.folder"],
      ["setOAuthToken", "fake-token-1"],
      ["setDeveloperKey", "test-picker-key"],
      ["setAppId", "82995712065"],
    ]),
  );
  const move = requests.find((r) => r.method === "PATCH")!;
  expect(move.path).toBe("/drive/v3/files/FILE1");
  expect(new URL(move.url).searchParams.get("addParents")).toBe("PICKED");
  expect(new URL(move.url).searchParams.get("removeParents")).toBe("APP");
  expect(await chosenFolder(page)).toEqual({ id: "PICKED", name: "Essays" });

  await page.locator("#final").press("End");
  await page.keyboard.type(" More.");
  await page.keyboard.press("ControlOrMeta+Shift+S");
  await expect(msg(page)).toHaveText("Saved to 📁 Essays ✓");
  expect(metadata(uploads(requests).at(-1)!).parents).toEqual(["PICKED"]);
  expect(await gis(page)).toBe(1);
});

test("Change before saving sets where the first save goes", async ({ page }) => {
  const requests = await mockGoogle(page);
  await openWithDraft(page);
  await pick(page, "PICKED", "Essays");
  await changeFolder(page);
  await expect(msg(page)).toHaveText("New saves go to 📁 Essays ✓");
  expect(requests.some((r) => r.method === "PATCH")).toBe(false);
  await showCard(page);
  await expect(page.locator("#drive-folder-name")).toHaveText("Essays");
  await expect(savedNote(page)).toHaveText("Not saved there yet.");

  await page.keyboard.press("ControlOrMeta+Shift+S");
  await expect(msg(page)).toHaveText("Saved to 📁 Essays ✓");
  expect(metadata(uploads(requests)[0]).parents).toEqual(["PICKED"]);

  await page.reload();
  await expect(page.locator("#drive-folder-name")).toHaveText("Essays");
});

test("cancelling the Picker moves nothing", async ({ page }) => {
  const requests = await mockGoogle(page);
  await openWithDraft(page);
  await cmd(page, "drive").click();
  await expect(msg(page)).toHaveText("Saved to 📁 Write or Explode ✓");
  await changeFolder(page);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __pickerCalls?: unknown[] }).__pickerCalls?.length ?? 0)).toBeGreaterThan(0);
  await expect(page.locator("#final")).toBeFocused();
  expect(requests.some((r) => r.method === "PATCH")).toBe(false);
  expect(await chosenFolder(page)).toBeNull();
});

test("if the file can't be moved, it says where it still is and keeps the old folder", async ({ page }) => {
  await mockGoogle(page, { move: () => ({ status: 403, body: { error: { code: 403, errors: [{ reason: "insufficientFilePermissions" }] } } }) });
  await openWithDraft(page);
  await cmd(page, "drive").click();
  await expect(msg(page)).toHaveText("Saved to 📁 Write or Explode ✓");
  await pick(page, "PICKED", "Essays");
  await changeFolder(page);
  await expect(msg(page)).toHaveText("Couldn’t move it to Essays, so it’s still in 📁 Write or Explode.");
  await expect(msg(page)).toHaveClass(/error/);
  await showCard(page);
  await expect(openFolder(page)).toHaveAttribute("href", folderUrl("APP"));
  expect(await chosenFolder(page)).toBeNull();
});

test("if the chosen folder refuses the file, it saves to Write or Explode and says so", async ({ page }) => {
  const requests = await mockGoogle(page, {
    upload: (parent) => (parent === "PICKED" ? { status: 404, body: { error: { code: 404, errors: [{ reason: "notFound" }] } } } : undefined),
  });
  await openWithDraft(page, { "woe.driveFolder": JSON.stringify({ id: "PICKED", name: "Essays" }) });
  await cmd(page, "drive").click();
  await expect(msg(page)).toContainText("Couldn’t save to Essays");
  await expect(msg(page)).toContainText("so it’s in 📁 Write or Explode instead ✓");
  await showCard(page);
  await expect(openFolder(page)).toHaveAttribute("href", folderUrl("APP"));
  expect(uploads(requests).map((r) => metadata(r).parents[0])).toEqual(["PICKED", "APP"]);
  expect(await chosenFolder(page)).toBeNull();
  expect(await storedDraft(page)).toBeNull();
});

test("when Drive is busy, the draft and folder are kept and Download still works", async ({ page }) => {
  await mockGoogle(page, { upload: () => ({ status: 403, body: { error: { code: 403, errors: [{ reason: "userRateLimitExceeded" }] } } }) });
  await openWithDraft(page, { "woe.driveFolder": JSON.stringify({ id: "PICKED", name: "Essays" }) });
  await cmd(page, "drive").click();
  await expect(msg(page)).toHaveText("Google Drive is busy. Try again in a moment.");
  await expect(msg(page)).toHaveClass(/error/);
  expect(await chosenFolder(page)).toEqual({ id: "PICKED", name: "Essays" });
  await expectText(page.locator("#final"), DRAFT);
  expect(await storedDraft(page)).not.toBeNull();
  const dl = page.waitForEvent("download");
  await cmd(page, "download").click();
  expect((await dl).suggestedFilename()).toMatch(/drive-test\.md$/);
});

for (const [mode, text] of [
  ["deny", "Drive access wasn’t allowed, so nothing was saved."],
  ["closed", "Google sign-in was closed, so nothing was saved."],
  ["blocked", "Your browser blocked the Google sign-in window."],
] as const) {
  test(`sign-in ${mode}: nothing is sent to Drive and the draft is kept`, async ({ page }) => {
    const requests = await mockGoogle(page);
    await openWithDraft(page);
    await setWin(page, "__gisMode", mode);
    await cmd(page, "drive").click();
    await expect(msg(page)).toContainText(text);
    await expect(msg(page)).toHaveClass(/error/);
    expect(requests).toHaveLength(0);
    expect(await storedDraft(page)).not.toBeNull();
    await expect(cmd(page, "drive")).toHaveAttribute("aria-disabled", "false");
  });
}

test("when Google's script can't load, it says so", async ({ page }) => {
  await openWithDraft(page); // Google is blocked by default
  await cmd(page, "drive").click();
  await expect(msg(page)).toHaveText("Couldn’t reach Google. Check your connection, or export instead.");
  await expectText(page.locator("#final"), DRAFT);
});

test("an expired sign-in asks again on the next press", async ({ page }) => {
  let first = true;
  await mockGoogle(page, {
    upload: () => {
      if (!first) return undefined;
      first = false;
      return { status: 401, body: { error: { code: 401 } } };
    },
  });
  await openWithDraft(page, { "woe.driveFolder": JSON.stringify({ id: "PICKED", name: "Essays" }) });
  await cmd(page, "drive").click();
  await expect(msg(page)).toContainText("Your Google sign-in ran out. Press");
  await cmd(page, "drive").click();
  await expect(msg(page)).toContainText("Saved to 📁 Essays ✓");
  expect(await gis(page)).toBe(2);
});

test("only one card is open at a time: moving from Export to Save to Drive swaps them at once", async ({ page }) => {
  await mockGoogle(page);
  await openWithDraft(page);
  await cmd(page, "download").hover();
  await expect(page.locator("#format-preview")).toBeVisible();
  await cmd(page, "drive").hover();
  await expect(page.locator("#drive-preview")).toBeVisible();
  // No waiting: Export's card must already be gone, not lingering on its close delay.
  expect(await page.locator("#format-preview").isHidden()).toBe(true);
});

test("offline, it says so without opening Google", async ({ page, context }) => {
  await mockGoogle(page);
  await openWithDraft(page);
  await context.setOffline(true);
  await cmd(page, "drive").click();
  await expect(msg(page)).toHaveText("You’re offline. Export instead.");
  expect(await gis(page)).toBe(0);
  await context.setOffline(false);
});

test("Cmd/Ctrl+S still downloads, without touching Drive", async ({ page }) => {
  const requests = await mockGoogle(page);
  await openWithDraft(page);
  const dl = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+s");
  await dl;
  await expect(msg(page)).toContainText("Exported");
  expect(requests).toHaveLength(0);
  expect(await gis(page)).toBe(0);
});

test("the new-draft card offers Drive: it saves, then starts a new draft", async ({ page }) => {
  const requests = await mockGoogle(page);
  await openWithDraft(page);
  await page.keyboard.press("ControlOrMeta+Enter");
  const card = page.locator("#new-confirm");
  await expect(card).toContainText("hasn’t been copied, exported or saved to Drive yet");
  await expect(cmd(page, "drive-new")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+S");
  await expectHome(page);
  expect(uploads(requests)).toHaveLength(1);
  expect(await storedDraft(page)).toBeNull();
});

test("if saving from the card fails, it stays on the draft and says why", async ({ page }) => {
  await mockGoogle(page, { upload: () => ({ status: 500, body: { error: { code: 500 } } }) });
  await openWithDraft(page);
  await page.keyboard.press("ControlOrMeta+Enter");
  await cmd(page, "drive-new").click();
  await expect(page.locator("#new-confirm")).toBeHidden();
  await expect(msg(page)).toHaveText("Google Drive is busy. Try again in a moment.");
  await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
  await expectText(page.locator("#final"), DRAFT);
});

test("Drive is hidden where Google doesn't know the address", async ({ page, baseURL }) => {
  await mockGoogle(page);
  // Serve the app from another host, as a preview URL would.
  const other = "http://preview.write-or-explode.test";
  await page.route(`${other}/**`, async (route) => {
    const response = await route.fetch({ url: route.request().url().replace(other, baseURL!.replace(/\/$/, "")) });
    await route.fulfill({ response });
  });
  await page.addInitScript((text) => {
    localStorage.setItem("woe.completedDraft", JSON.stringify({ text, title: "", completedAt: "2026-12-14T10:00:00.000Z", elapsedMs: 0 }));
  }, DRAFT);
  await page.goto(`${other}/`);
  await expect(page.getByRole("heading", { name: "Done." })).toBeVisible();
  await expect(page.locator("#drive-group")).toBeHidden();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.locator("#new-confirm")).toContainText("hasn’t been copied or exported yet");
  await expect(cmd(page, "drive-new")).toBeHidden();
  await page.keyboard.press("ControlOrMeta+Shift+S");
  await expect(page.locator("#new-confirm")).toBeVisible(); // nothing happened
  // A request still being forwarded when the test ends would fail the run ("route.fetch: Test ended").
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

// ----- Signed in: Drive access comes from the account, with no Google window -----

test.describe("signed in", () => {
  const SIGNED_IN = (drive = true) => ({ status: 200, body: { user: { ...ADA, drive } } });
  /** Count requests for Google's sign-in script (the popup's library). */
  const gisLoads = (page: Page) => {
    let n = 0;
    page.on("request", (r) => {
      if (r.url().startsWith("https://accounts.google.com/")) n++;
    });
    return () => n;
  };

  test("Save to Drive uses the account's Drive access: no Google window, nothing loaded from Google", async ({ page }) => {
    const api = stub({ me: SIGNED_IN() });
    await api.setup(page);
    const requests = await mockGoogle(page);
    const loads = gisLoads(page);
    await openWithDraft(page);
    await page.waitForLoadState("networkidle");
    await page.keyboard.press("ControlOrMeta+Shift+S");
    await expect(msg(page)).toHaveText("Saved to 📁 Write or Explode ✓");
    expect(requests.every((r) => r.auth === "Bearer server-token-1")).toBe(true);
    expect(loads()).toBe(0);
    expect(api.sent.filter((r) => new URL(r.url()).pathname === "/api/drive/token")).toHaveLength(1);
  });

  test("the folder Picker gets the account's token too", async ({ page }) => {
    const api = stub({ me: SIGNED_IN() });
    await api.setup(page);
    await mockGoogle(page);
    await openWithDraft(page);
    await pick(page, "F1", "Essays");
    await changeFolder(page);
    await expect(msg(page)).toContainText("New saves go to 📁 Essays ✓");
    const calls = await page.evaluate(() => (window as unknown as { __pickerCalls: unknown[][] }).__pickerCalls);
    expect(calls).toContainEqual(["setOAuthToken", "server-token-1"]);
  });

  for (const [cmdName, press] of [
    ["drive", (page: Page) => page.keyboard.press("ControlOrMeta+Shift+S")],
    ["drive-new", async (page: Page) => {
      await page.keyboard.press("ControlOrMeta+Enter");
      await page.keyboard.press("ControlOrMeta+Shift+S");
    }],
  ] as const) {
    test(`not connected yet (${cmdName}): one trip to Google to allow Drive, then it saves by itself`, async ({ page }) => {
      const api = stub({ me: SIGNED_IN(false) });
      await api.setup(page);
      const requests = await mockGoogle(page);
      let dialogs = 0;
      page.on("dialog", (d) => {
        dialogs++;
        void d.dismiss();
      });
      await openWithDraft(page);
      await page.waitForLoadState("networkidle");
      await press(page);
      if (cmdName === "drive") {
        await expect(msg(page)).toHaveText("Saved to 📁 Write or Explode ✓");
        await expect(page.locator("#final")).toContainText("The fog came off the water");
      } else {
        // The start page shows for a moment while the page loads: wait for the save itself.
        await expect.poll(() => uploads(requests).length).toBe(1);
        await expectHome(page);
        await expect(page.locator("#screen-complete")).toBeHidden();
      }
      const [start] = api.authStarts();
      expect(start.searchParams.get("drive")).toBe("1");
      expect(dialogs).toBe(0); // no "Leave site?" on the way out
      expect(uploads(requests)).toHaveLength(1);
      expect(media(uploads(requests)[0])).toContain("The fog came off the water like smoke.");
      expect(new URL(page.url()).search).toBe("");
      expect(await page.evaluate(() => sessionStorage.getItem("woe.driveResume"))).toBeNull();
    });
  }

  test("Google revoked it: the Worker's 409 sends them to reconnect, and the save finishes", async ({ page }) => {
    const api = stub({ me: SIGNED_IN(), driveToken: [{ status: 409, body: { error: "drive_not_connected" } }] });
    await api.setup(page);
    const requests = await mockGoogle(page);
    await openWithDraft(page);
    await page.waitForLoadState("networkidle");
    await page.keyboard.press("ControlOrMeta+Shift+S");
    await expect(msg(page)).toHaveText("Saved to 📁 Write or Explode ✓");
    expect(api.authStarts()).toHaveLength(1);
    expect(uploads(requests)).toHaveLength(1);
  });

  test("if they don't allow Drive, nothing is saved and the draft stays", async ({ page }) => {
    const api = stub({ me: SIGNED_IN(false), authReturn: () => "drive=denied" });
    await api.setup(page);
    const requests = await mockGoogle(page);
    await openWithDraft(page);
    await page.waitForLoadState("networkidle");
    await page.keyboard.press("ControlOrMeta+Shift+S");
    await expect(msg(page)).toHaveText("Drive access wasn’t allowed, so nothing was saved.");
    await expect(page.locator("#final")).toContainText("The fog came off the water");
    expect(uploads(requests)).toHaveLength(0);
    expect(await storedDraft(page)).not.toBeNull();
  });

  test("if the session ended, it says so and shows Sign in again", async ({ page }) => {
    const api = stub({ me: [SIGNED_IN(), { status: 401, body: { error: "signed_out" } }], driveToken: [{ status: 401, body: { error: "signed_out" } }] });
    await api.setup(page);
    const requests = await mockGoogle(page);
    await openWithDraft(page);
    await page.waitForLoadState("networkidle");
    await page.keyboard.press("ControlOrMeta+Shift+S");
    await expect(msg(page)).toContainText("You’re signed out, so nothing was saved.");
    expect(uploads(requests)).toHaveLength(0);
    await expect.poll(() => api.sent.filter((r) => new URL(r.url()).pathname === "/api/me").length).toBe(2);
  });
});
