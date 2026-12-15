import { test as base } from "@playwright/test";

export { expect, type Locator, type Page } from "@playwright/test";

/** Google hosts the app may call. Tests never reach the real ones. */
export const GOOGLE_HOSTS = [
  "https://accounts.google.com/**",
  "https://apis.google.com/**",
  "https://www.googleapis.com/**",
  "https://docs.google.com/**",
];

/**
 * Every test blocks Google, so nothing (such as the sign-in script the Done
 * screen preloads) can reach it. Tests that need Google route these hosts to
 * fakes on the page, which takes priority.
 */
export const test = base.extend<{ blockGoogle: void }>({
  blockGoogle: [
    async ({ context }, use) => {
      for (const host of GOOGLE_HOSTS) await context.route(host, (r) => r.abort());
      await use();
    },
    { auto: true },
  ],
});
