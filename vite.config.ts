import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// Single self-contained dist/index.html: runs from file:// and any static host.
export default defineConfig({
  base: "./",
  plugins: [viteSingleFile()],
  // Same origin for dev and preview, so one authorized OAuth origin covers both.
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
  test: { environment: "jsdom", include: ["tests/**/*.test.ts"] },
});
