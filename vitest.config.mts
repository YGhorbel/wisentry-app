import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["tests/setup/next-font.ts"],
    // Many tests render whole pages or boards: CPU work, not timers. Alone each takes well under 1 s, but a full run in
    // parallel on a loaded host takes 2.5 to 5+ s, past the 5 s default. One timeout here, not one per file.
    testTimeout: 15_000,
  },
});
