import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Worker tests run inside workerd (the Workers runtime) with an in-memory D1.
// No wrangler.jsonc here: tests never need dist/, real database ids or the network.
export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      main: path.join(import.meta.dirname, "index.ts"),
      miniflare: {
        compatibilityDate: "2026-12-14",
        d1Databases: ["DB"],
        bindings: {
          GOOGLE_CLIENT_SECRET: "test-secret",
          // 32 bytes of 0x01, base64. Test only.
          DRIVE_TOKEN_KEY: "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=",
          TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, "../migrations")),
        },
      },
    })),
  ],
  test: {
    name: "worker",
    root: import.meta.dirname,
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/apply-migrations.ts"],
  },
});
