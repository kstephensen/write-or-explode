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
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
