import { defineConfig, devices } from "@playwright/test";
import { localUrl } from "./lib/local";

// Local only: both URLs must be localhost (lib/local.ts throws otherwise), so this never runs against a deployed host.
const baseURL = localUrl(process.env.E2E_BASE_URL, "http://localhost:3000");
// E2E_BROWSER_CHANNEL=chrome uses the installed Google Chrome instead of `npx playwright install chromium`.
const channel = process.env.E2E_BROWSER_CHANNEL?.trim() || undefined;

export default defineConfig({
  // The alpha path is one founder walking through the steps in order, so nothing runs in parallel and nothing retries.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 180_000,
  expect: { timeout: 30_000 },
  reporter: [["list"]],
  use: { baseURL, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    // Pure checks of the helpers. No browser, no stack.
    { name: "unit", testDir: "./unit" },
    { name: "alpha", testDir: "./alpha", use: { ...devices["Desktop Chrome"], channel } },
    // Studio pages on a production build hydrate (no stuck skeletons). Needs a running web with the fixed dev session.
    { name: "studio", testDir: "./studio", use: { ...devices["Desktop Chrome"], channel } },
  ],
});
