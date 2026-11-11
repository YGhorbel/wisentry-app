import { defineConfig } from "vitest/config";

// Real Chromium. Local and Docker only: not part of the normal CI job.
export default defineConfig({ test: { environment: "node", include: ["tests/e2e/**/*.test.ts"], testTimeout: 90_000, hookTimeout: 90_000 } });
