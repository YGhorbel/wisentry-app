// Exit check 1 (brick 3): a URL turn at the browser. Needs `docker compose up` (db, agents) and the web image built.
// Every site gets a throwaway project id (DEV_PROJECT_ID) so existing rows are never touched. Usage: node tests/e2e/check1-url-timing.mjs ynab,monarch
import { execSync } from "node:child_process";
import { chromium } from "@playwright/test";

const SITES = { ynab: "https://www.ynab.com/", monarch: "https://www.monarchmoney.com/", goodbudget: "https://goodbudget.com/", strava: "https://www.strava.com/", streaks: "https://streaksapp.com/", tractive: "https://tractive.com/en", "fi-collar": "https://tryfi.com/", "the-ordinary": "https://theordinary.com/", curology: "https://curology.com/", headspace: "https://www.headspace.com/" };
const only = (process.argv[2] ?? "").split(",").filter(Boolean);
const base = "http://localhost:3000";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const browser = await chromium.launch({ channel: "chrome" });

for (const [id, url] of Object.entries(SITES)) {
  if (only.length && !only.includes(id)) continue;
  const project = `ui-check-${id}-${Date.now().toString(36)}`.slice(0, 40);
  execSync("docker compose up -d --no-deps --force-recreate web", { env: { ...process.env, DEV_PROJECT_ID: project }, stdio: "ignore" });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/onboarding`)).status === 200) break; } catch {} await sleep(500); }
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await page.goto(`${base}/onboarding`);
  await page.getByLabel("Your message").waitFor();
  await page.evaluate(() => {
    const t = (window.__t = {});
    const seen = () => {
      const now = performance.now();
      if (!t.checklist && document.querySelector('[aria-label="Reading your site"]')) t.checklist = now;
      const prod = document.querySelector("aside [data-field=product] button");
      if (!t.brief && prod && !/Tap to add/.test(prod.textContent ?? "")) t.brief = now;
    };
    new MutationObserver(seen).observe(document.body, { subtree: true, childList: true, characterData: true });
    document.addEventListener("click", () => { t.t0 = performance.now(); }, { once: true, capture: true });
  });
  await page.getByLabel("Your message").fill(url);
  await page.getByRole("button", { name: "Send" }).click();
  let t = null;
  try { await page.waitForFunction(() => window.__t.brief, null, { timeout: 90_000 }); } catch {}
  t = await page.evaluate(() => window.__t);
  await page.waitForTimeout(1500);
  const product = await page.locator("aside [data-field=product] button").innerText().catch(() => "");
  const oneLiner = await page.locator("aside [data-field=oneLiner] button").innerText().catch(() => "");
  const reply = (await page.locator("[data-role=assistant]").allInnerTexts()).join(" | ").slice(0, 220);
  const sec = (v) => (v && t.t0 ? +((v - t.t0) / 1000).toFixed(1) : null);
  results.push({ id, briefSec: sec(t.brief), checklistSeenSec: sec(t.checklist), under20: sec(t.brief) !== null && sec(t.brief) < 20 && sec(t.checklist) !== null && sec(t.checklist) < sec(t.brief), product, oneLiner, reply });
  console.log(JSON.stringify(results.at(-1)));
  await page.context().close();
}
await browser.close();
const ok = results.filter((r) => r.under20).length;
console.log(JSON.stringify({ sites: results.length, under20WithChecklist: ok, medianSec: (() => { const v = results.map((r) => r.briefSec).filter((x) => x !== null).sort((a, b) => a - b); return v.length ? +((v[Math.floor((v.length - 1) / 2)] + v[Math.ceil((v.length - 1) / 2)]) / 2).toFixed(1) : null; })() }));
