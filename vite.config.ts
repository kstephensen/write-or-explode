import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// Single self-contained dist/index.html: runs from file:// and any static host.
export default defineConfig({
  base: "./",
  plugins: [viteSingleFile()],
  // /api goes to `wrangler dev` (npm run dev:api) when it's running. Without it, the account
  // spot on the start page just stays hidden. The e2e server turns the proxy off, so a Worker
  // you have running can't affect the tests.
  server: {
    port: 5173,
    strictPort: true,
    proxy: process.env.WOE_NO_API_PROXY ? undefined : { "/api": "http://localhost:8787" },
  },
  preview: { port: 5173, strictPort: true },
  test: {
    projects: [
      { extends: true, test: { name: "app", environment: "jsdom", include: ["tests/**/*.test.ts"] } },
      "./worker/vitest.config.ts",
    ],
  },
});
