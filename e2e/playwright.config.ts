import { defineConfig, devices } from "@playwright/test";
import { localUrl } from "./lib/local";

// Local only: both URLs must be localhost (lib/local.ts throws otherwise), so this never runs against a deployed host.
const baseURL = localUrl(process.env.E2E_BASE_URL, "http://localhost:3000");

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
    { name: "alpha", testDir: "./alpha", use: { ...devices["Desktop Chrome"] } },
  ],
});
