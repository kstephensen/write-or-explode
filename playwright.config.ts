import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  reporter: "list",
  use: { baseURL: "http://localhost:5174" },
  webServer: {
    // Own port and never reused, so a dev server you have open can't affect the tests.
    command: "npx vite --port 5174 --strictPort --bypass-lock",
    url: "http://localhost:5174",
    reuseExistingServer: false,
    // A fake Picker key, so Drive's Change shows (beats any real key in .env.local),
    // and no /api proxy: the e2e tests fake the API themselves.
    env: { VITE_GOOGLE_PICKER_API_KEY: "test-picker-key", WOE_NO_API_PROXY: "1" },
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
