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
    // A fake Picker key, so "Choose folder" shows. Beats any real key in .env.local.
    env: { VITE_GOOGLE_PICKER_API_KEY: "test-picker-key" },
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
