import { defineConfig } from "vitest/config";

// The default 5 s limit is too tight for the first test of a file that imports a heavy module
// while the whole suite runs in parallel (seen locally and likely on CI runners).
export default defineConfig({ test: { environment: "node", include: ["tests/**/*.test.ts"], testTimeout: 20_000, hookTimeout: 30_000 } });
