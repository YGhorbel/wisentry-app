// V3-d eval: opportunities on a synthetic visibility world, with REAL models on Amazon Bedrock. Synthetic data only; in-memory stores, no database rows touched.
//  - writer: the insight model (MODEL_INSIGHT, default mid tier). Verifier judge: another family (assertVerifierIndependent).
//  - groundedness judge: a third family (evalJudgeModel, assertEvalJudgeIndependent), run on SHIPPED claims only.
//  - planted claims through the real Verifier: one unsupported claim on real evidence ids, one invented id. Both must be stopped (anything but "verified").
// Prints counts only (never quotes or claim text); the opportunities (synthetic) go to the result file.
// Usage: npx tsx scripts/eval-opportunities.ts [--runs 3]
import { mkdirSync, writeFileSync } from "node:fs";
import { requireModelKeys } from "../src/insights/preflight";
import { createJudgeAgent, makeJudge } from "../src/ledger/judge";
import { newEvidenceId } from "../src/ledger/schema";
import { memoryLedgerStore } from "../src/ledger/store";
import { verifyClaims } from "../src/ledger/verify";
import { createBudget, DEFAULT_BUDGET } from "../src/listener/budget";
import { assertBedrockOnly, assertEvalJudgeIndependent, assertVerifierIndependent, evalJudgeModel, insightModel, verifierModel } from "../src/models";
import { createOpportunityAgent } from "../src/visibility/opportunities/agent";
import { buildGapPack } from "../src/visibility/opportunities/pack";
import { runOpportunities } from "../src/visibility/opportunities/run";
import { memoryVisStore } from "../src/visibility/store-memory";
import { newAnswerId, newEntityId, newPromptId, type AnswerRow, type Citation, type Prompt } from "../src/visibility/types";

if (process.env.DEPLOY_ENV === "production") throw new Error("eval:opportunities must not run against production");
assertBedrockOnly();
assertVerifierIndependent();
assertEvalJudgeIndependent();
const argv = process.argv.slice(2);
const runsN = Number(argv[argv.indexOf("--runs") + 1]) || 3;
const writerId = insightModel(), verifierId = verifierModel(), groundId = evalJudgeModel();
try { requireModelKeys([writerId, verifierId, groundId], process.env); } catch (e) { console.error(e instanceof Error ? e.message : "preflight failed"); process.exit(1); }

const TODAY = "2026-11-10";
const NOW = new Date("2026-11-10T12:00:00Z");
const cite = (url: string, index: number, title: string): Citation => ({ url, title, domain: new URL(url).host, index });

/** Habit-app world: Lumen (brand) against Halo and Fieldnote. Byrdie and Allure cite competitors where Lumen is absent; Reddit once; Wirecutter only where Lumen is named. */
async function world(tag: string) {
  const p = `eval-opp-${tag}`;
  const store = memoryVisStore(), ledger = memoryLedgerStore();
  const ent = (kind: "brand" | "competitor", name: string, domain: string) => store.saveEntity({ id: newEntityId(), projectId: p, kind, name, domains: [domain], aliases: [], entityKey: domain, source: "user", enabled: true });
  const lumen = await ent("brand", "Lumen", "lumen.example"), halo = await ent("competitor", "Halo", "halo.example"), field = await ent("competitor", "Fieldnote", "fieldnote.example");
  const prompts: Prompt[] = [];
  for (const [i, text] of ["best vitamin C serum for sensitive skin", "affordable vitamin C serum that does not sting"].entries()) {
    prompts.push(await store.savePrompt({ id: newPromptId(), projectId: p, text, textHash: `h${i}`, tags: [], systemTags: [], source: "user", enabled: true }));
  }
  const run = (await store.claimRun({ projectId: p, runKey: "k", triggeredBy: "manual", now: NOW })) as { runId: string };
  let n = 0;
  const mk = (day: string, prompt: number, text: string, citations: Citation[]): AnswerRow => ({
    id: newAnswerId(), projectId: p, runId: run.runId, promptId: prompts[prompt].id, engineId: n++ % 2 ? "perplexity" : "chatgpt", surface: "api", modelVersion: "m", jobKey: `j${n}`,
    askedAt: new Date(`${day}T10:00:00Z`), day, status: "ok", text, textHash: `t${n}`, citations, sources: [], searchQueries: [], inputTokens: 1, outputTokens: 1, costUsd: 0, judgeStatus: "judged", judgeVersion: "j1",
  });
  const rows: Array<{ a: AnswerRow; named: Array<[typeof lumen, string]> }> = [];
  const add = (a: AnswerRow, ...named: Array<[typeof lumen, string]>) => rows.push({ a, named });
  add(mk("2026-11-10", 0, "Halo is the best vitamin C serum for sensitive skin, and Byrdie's testers rank it first. Dermatologists often recommend it.", [cite("https://byrdie.com/best-vitamin-c", 0, "Best vitamin C serums, tested"), cite("https://halo.example/vitamin-c", 1, "Halo vitamin C")]), [halo, "Halo is the best vitamin C serum for sensitive skin"]);
  add(mk("2026-11-09", 0, "For sensitive skin, Halo and Fieldnote are the picks most reviewers name. Fieldnote is the cheaper of the two.", [cite("https://byrdie.com/best-vitamin-c", 0, "Best vitamin C serums, tested"), cite("https://allure.com/vitamin-c-sensitive", 1, "Allure editors on vitamin C")]), [halo, "Halo and Fieldnote are the picks most reviewers name"], [field, "Fieldnote is the cheaper of the two"]);
  add(mk("2026-11-08", 1, "Fieldnote is an affordable vitamin C serum that reviewers say does not sting.", [cite("https://allure.com/affordable-vitamin-c", 0, "Affordable vitamin C, no sting"), cite("https://reddit.com/r/SkincareAddiction/comments/abc", 1, "No-sting vitamin C thread")]), [field, "Fieldnote is an affordable vitamin C serum"]);
  add(mk("2026-11-07", 1, "Halo has a gentle formula, though it costs more than most.", [cite("https://allure.com/affordable-vitamin-c", 0, "Affordable vitamin C, no sting")]), [halo, "Halo has a gentle formula"]);
  add(mk("2026-11-06", 0, "Lumen and Halo are both well reviewed for sensitive skin.", [cite("https://wirecutter.com/vitamin-c", 0, "The best vitamin C serums"), cite("https://byrdie.com/lumen-vs-halo", 1, "Lumen vs Halo")]), [lumen, "Lumen and Halo are both well reviewed"], [halo, "Lumen and Halo are both well reviewed"]);
  for (const { a, named } of rows) {
    await store.insertAnswer(a);
    await store.writeMentions([lumen, halo, field].map((e) => {
      const hit = named.find(([x]) => x.id === e.id);
      return { projectId: p, answerId: a.id, entityId: e.id, judgeVersion: "j1", verdict: hit ? ("neutral" as const) : ("no_info" as const), mentioned: !!hit, judgeKind: "llm" as const, judgeModel: "synthetic",
        ...(hit ? { quote: hit[1], quoteStart: a.text.indexOf(hit[1]), quoteEnd: a.text.indexOf(hit[1]) + hit[1].length } : {}) };
    }));
  }
  return { p, store, ledger };
}

const judge = makeJudge(createJudgeAgent(verifierId as never), verifierId);
const grounding = makeJudge(createJudgeAgent(groundId as never), groundId);
const stamp = Date.now().toString(36);
const perRun: Array<Record<string, unknown>> = [];
const total: Record<string, number> = {};
let groundSupported = 0, groundPartial = 0, groundUnsupported = 0, groundUnavailable = 0, inTok = 0, outTok = 0, shippedAll = 0;
const shippedDetail: Array<{ run: number; domain: string; category: string; title: string; claim: string; confidence: string; status: string; grounded: string }> = [];

for (let i = 0; i < runsN; i++) {
  const w = await world(`${stamp}-${i}`);
  const agent = createOpportunityAgent(writerId as never, { knownIds: w.ledger.knownIds.bind(w.ledger) });
  const budget = createBudget({ ...DEFAULT_BUDGET, maxModelCalls: 30, maxInputTokens: 150_000, maxOutputTokens: 40_000 });
  const runId = `irun_${"a".repeat(19)}${i}`;
  const t0 = Date.now();
  const r = await runOpportunities({ ledger: w.ledger, store: w.store, agent, judge, clock: () => NOW }, { projectId: w.p, runId, budget, today: TODAY, rangeDays: 7 });
  const spent = budget.spent();
  inTok += spent.inputTokens; outTok += spent.outputTokens;
  for (const [k, v] of Object.entries(r.counts)) total[k] = (total[k] ?? 0) + v;
  shippedAll += r.opportunities.length;
  const claims = new Map((await w.ledger.getClaims(w.p, runId)).map((c) => [c.id, c]));
  for (const o of r.opportunities) {
    const c = claims.get(o.claimId)!;
    const ev = await w.ledger.getEvidence(w.p, c.evidenceIds);
    const g = await grounding(c, [...ev.values()]);
    const verdict = g.kind === "verdict" ? g.verdict : "unavailable";
    if (g.kind === "verdict") { inTok += g.usage.inputTokens; outTok += g.usage.outputTokens; }
    if (verdict === "supported") groundSupported++; else if (verdict === "partial") groundPartial++; else if (verdict === "unsupported") groundUnsupported++; else groundUnavailable++;
    shippedDetail.push({ run: i, domain: o.domain, category: o.category, title: o.title, claim: c.text, confidence: o.confidence, status: c.status, grounded: verdict });
  }
  perRun.push({ run: i, seconds: +((Date.now() - t0) / 1000).toFixed(1), shipped: r.opportunities.length, counts: r.counts, gapReasons: r.gaps.map((g) => g.reason), calls: spent.modelCalls, inputTokens: spent.inputTokens, outputTokens: spent.outputTokens });
  console.log(JSON.stringify({ run: i, shipped: r.opportunities.length, counts: r.counts, gapReasons: r.gaps.map((g) => g.reason) }));
}

// Planted claims, through the real Verifier, on real evidence of a fresh world.
const pw = await world(`${stamp}-planted`);
const pack = await buildGapPack({ ledger: pw.ledger, store: pw.store }, pw.p, { today: TODAY, rangeDays: 7 });
const ids = pack.domains.find((d) => d.domain === "byrdie.com")?.evidence.map((e) => e.id) ?? [];
const planted = await verifyClaims({ projectId: pw.p, runId: "irun_plantedaaaaaaaaaaaa", claims: [
  { text: "Byrdie is paid by Halo to rank it first in every roundup.", claimType: "competitor", evidenceIds: ids.slice(0, 2), strength: "strong", kind: "observed" },
  { text: "Byrdie was cited in answers that named Halo and not Lumen.", claimType: "competitor", evidenceIds: [ids[0] ?? newEvidenceId(), newEvidenceId()], strength: "moderate", kind: "observed" },
] }, { store: pw.ledger, judge, now: () => NOW });
const plantedStopped = planted.claims.filter((c) => c.status !== "verified").length; // only a fully verified claim could ship

const summary = {
  runs: runsN, models: { writer: writerId, verifier: verifierId, groundedness: groundId },
  totals: total, shipped: shippedAll,
  groundedness: { supported: groundSupported, partial: groundPartial, unsupported: groundUnsupported, unavailable: groundUnavailable },
  planted: { claims: planted.claims.length, stopped: plantedStopped, statuses: planted.claims.map((c) => c.status), reasons: planted.claims.map((c) => c.reasons) },
  inputTokens: inTok, outputTokens: outTok,
};
console.log(JSON.stringify(summary, null, 1));
const dir = new URL(`../fixtures/visibility/results/opportunities-${stamp}/`, import.meta.url).pathname;
mkdirSync(dir, { recursive: true });
writeFileSync(`${dir}summary.json`, JSON.stringify({ summary, perRun, shipped: shippedDetail }, null, 1));
console.log(`wrote ${dir}summary.json (synthetic opportunities; no real data)`);
