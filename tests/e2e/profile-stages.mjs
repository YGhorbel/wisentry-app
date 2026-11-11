// Batch 3c profile: per-stage and per-model-call timings for a URL turn, cold (fetch cache bypassed), sites interleaved over rounds.
// Needs the stack started with PROFILE_STAGES=1 PROFILE_BYPASS_CACHE=1 (see compose.yaml). Throwaway project id per run; no rows are deleted.
// Usage: node tests/e2e/profile-stages.mjs [rounds=2] [site,site,...]
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const SITES = { ynab: "https://www.ynab.com/", monarch: "https://www.monarchmoney.com/", goodbudget: "https://goodbudget.com/", strava: "https://www.strava.com/", streaks: "https://streaksapp.com/", tractive: "https://tractive.com/en", "fi-collar": "https://tryfi.com/", "the-ordinary": "https://theordinary.com/", curology: "https://curology.com/", headspace: "https://www.headspace.com/" };
const rounds = Number(process.argv[2] ?? 2);
const only = (process.argv[3] ?? "").split(",").filter(Boolean);
const ids = Object.keys(SITES).filter((id) => !only.length || only.includes(id));
const base = "http://localhost:3000";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const runs = [];
const browser = await chromium.launch({ channel: "chrome" });

async function once(id, round) {
  const project = `prof-${id}-${round}-${Date.now().toString(36)}`.slice(0, 40);
  execSync("docker compose up -d --no-deps --force-recreate web", { env: { ...process.env, DEV_PROJECT_ID: project }, stdio: "ignore" });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/onboarding`)).status === 200) break; } catch {} await sleep(500); }
  const since = new Date().toISOString();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await page.goto(`${base}/onboarding`);
  await page.getByLabel("Your message").waitFor();
  await page.evaluate(() => {
    const t = (window.__t = {});
    new MutationObserver(() => {
      const prod = document.querySelector("aside [data-field=product] button");
      if (!t.brief && prod && !/Tap to add/.test(prod.textContent ?? "")) t.brief = performance.now();
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
    document.addEventListener("click", () => { t.t0 = performance.now(); }, { once: true, capture: true });
  });
  await page.getByLabel("Your message").fill(SITES[id]);
  await page.getByRole("button", { name: "Send" }).click();
  try { await page.waitForFunction(() => window.__t.brief, null, { timeout: 90_000 }); } catch {}
  const t = await page.evaluate(() => window.__t);
  await page.waitForTimeout(8000); // let trailing model calls and the turn end log their lines
  await page.context().close();
  const raw = execSync(`docker compose logs agents --no-log-prefix --since ${since}`, { encoding: "utf8", maxBuffer: 64e6 });
  const lines = raw.split("\n").filter((l) => l.startsWith('{"p":1')).map((l) => JSON.parse(l));
  const t0 = lines.find((l) => l.stage === "turn.start")?.t;
  const rel = (l) => (t0 ? +((l.t - t0) / 1000).toFixed(2) : null);
  const stage = (n) => lines.find((l) => l.stage === n);
  const steps = stage("site.steps");
  const models = lines.filter((l) => l.stage === "model").map((l) => ({ kind: l.kind, model: l.model, stream: l.stream, endAtSec: rel(l), headersMs: l.headersMs, firstChunkMs: l.firstChunkMs, totalMs: l.totalMs, inTok: l.inTok, outTok: l.outTok, reasoningTok: l.reasoningTok }));
  return {
    id, round, browserBriefSec: t.brief && t.t0 ? +((t.brief - t.t0) / 1000).toFixed(1) : null,
    dbReadsSec: stage("turn.dbReads") ? rel(stage("turn.dbReads")) : null,
    readSiteMs: stage("turn.readSite")?.ms, understandMs: stage("turn.understand")?.ms, respondMs: stage("turn.respond")?.ms,
    briefEmitSec: stage("turn.briefEmit") ? rel(stage("turn.briefEmit")) : null, turnEndSec: stage("turn.end") ? rel(stage("turn.end")) : null,
    siteSteps: steps?.steps, cached: steps?.cached, siteStatus: steps?.status, siteReason: steps?.reason, models,
  };
}

for (let r = 1; r <= rounds; r++) {
  for (const id of ids) {
    const row = await once(id, r);
    runs.push(row);
    console.log(JSON.stringify({ id, r, browserBriefSec: row.browserBriefSec, readSiteMs: row.readSiteMs, status: row.siteStatus, reason: row.siteReason, briefEmitSec: row.briefEmitSec }));
  }
}
await browser.close();
const out = process.env.PROFILE_OUT ?? "profile-runs.json";
writeFileSync(out, JSON.stringify(runs, null, 1));
console.log(`wrote ${out}`);
