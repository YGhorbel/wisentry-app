// B10 (issue #246): no app page scrolls sideways at 375px, with the sidebar drawer closed and open. Run by hand, not in CI.
// Needs a running app (`npm run build && npx next start -p 3310`). Read-only: it only loads pages and opens the drawer.
// Usage: node tests/e2e/app-375.mjs [baseUrl]   (or APP_BASE_URL=...; default http://localhost:3310, never 3000)
import { chromium } from "@playwright/test";

const base = (process.argv[2] ?? process.env.APP_BASE_URL ?? "http://localhost:3310").replace(/\/$/, "");
const ROUTES = [
  "/dashboard",
  "/dashboard/visibility",
  "/dashboard/share-of-voice",
  "/dashboard/sentiment",
  "/dashboard/mentions",
  "/dashboard/citations",
  "/dashboard/sources",
  "/dashboard/responses",
  "/dashboard/answers",
  "/dashboard/searches",
  "/dashboard/query-fan-out",
  "/dashboard/opportunities",
  "/dashboard/seo",
  "/dashboard/settings/brand",
  "/dashboard/settings/competitors",
  "/dashboard/settings/llms",
  "/dashboard/settings/prompts",
  "/studio",
  "/studio?q=Chart%20my%20share%20of%20voice%20against%20competitors",
  "/studio/inbox",
  "/studio/claims",
  "/studio/gaps",
  "/studio/runs",
  "/studio/scheduled",
  "/studio/plugins",
  "/studio/plugins/gsc",
  "/studio/settings",
  "/studio/p/pg_sample00000000001",
];

// The page, the body and main (main clips with overflow-x-hidden, so its scrollWidth shows content pushed past the edge).
const overflow = (page) =>
  page.evaluate(() => {
    const d = (el) => (el ? el.scrollWidth - el.clientWidth : 0);
    return { doc: d(document.documentElement), body: d(document.body), main: d(document.getElementById("app-main")) };
  });
const fits = (o) => o.doc <= 0 && o.body <= 0 && o.main <= 0;

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || "chrome" }); // as check5-ui.mjs; PW_CHANNEL=chromium for the bundled one
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
const page = await ctx.newPage();
let failed = 0;
for (const route of ROUTES) {
  // Not "networkidle": live pages poll the gateway, so the network never goes quiet. Load, then let layout settle.
  const res = await page.goto(`${base}${route}`, { waitUntil: "load" }).catch((e) => (console.log(`  ${route}: ${e.message.split("\n")[0]}`), null));
  await page.waitForTimeout(800);
  const status = res?.status() ?? 0;
  const closed = await overflow(page);
  let open = null;
  const trigger = page.getByRole("button", { name: "Toggle Sidebar" }).first();
  if (await trigger.isVisible().catch(() => false)) {
    await trigger.click();
    await page.getByRole("dialog").waitFor({ timeout: 5_000 }).catch(() => {});
    await page.waitForTimeout(300);
    open = await overflow(page);
    await page.keyboard.press("Escape");
  }
  const pass = status === 200 && fits(closed) && (open === null || fits(open));
  if (!pass) failed++;
  console.log(`${pass ? "PASS" : "FAIL"}  ${route}  status=${status} closed=${JSON.stringify(closed)} open=${JSON.stringify(open)}`);
}
await browser.close();
console.log(`${ROUTES.length - failed}/${ROUTES.length} routes fit at 375px`);
process.exit(failed ? 1 : 0);
