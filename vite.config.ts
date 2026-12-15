import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// Single self-contained dist/index.html: runs from file:// and any static host.
export default defineConfig({
  base: "./",
  plugins: [viteSingleFile()],
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
  test: { environment: "jsdom", include: ["tests/**/*.test.ts"] },
});
