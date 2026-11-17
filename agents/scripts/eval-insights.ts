// Brick 6 eval: the three insight modes on four synthetic golden Briefs, with REAL models. One run, nothing tuned (accuracy work is deferred until paid models).
//  - generators: mid tier (modes), cheap tier (theme labels, quote picks). Verifier judge: another family (assertVerifierIndependent).
//  - groundedness judge: a third family (evalJudgeModel, assertEvalJudgeIndependent), run on SHIPPED claims only.
//  - planted claims, per Brief, through the same guarded agents and the real Verifier: one unsupported claim on real ids, one invented id.
//  - embedder: Bedrock only when AWS credentials are in the environment; otherwise the run is FILTER-ONLY (no semantic search, no clustering) and says so.
// Prints counts and rates only (never quotes, labels or claim text). Claim text of shipped claims goes to a separate local file, eval-insights-claims-<stamp>.json (git-ignored), for a person to re-read. Throwaway ids (eval-insight-<niche>-<stamp>), in-memory stores: no database rows are touched.
// Synthetic data only; no saved research text is read. Usage: set -a; . ../.env; set +a; npx tsx scripts/eval-insights.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { NICHES, goldenBrief, groupsFound, loadGolden, seedGolden } from "../fixtures/insights/load";
import { createJudgeAgent, makeJudge } from "../src/ledger/judge";
import { newEvidenceId } from "../src/ledger/schema";
import { memoryLedgerStore } from "../src/ledger/store";
import { createBudget, DEFAULT_BUDGET } from "../src/listener/budget";
import { wilson } from "../src/listener/stats";
import { memoryListenerStore } from "../src/listener/store";
import { createInsightAgents } from "../src/insights/agents";
import { createThemeLabeller } from "../src/insights/label";
import { quoteBlock } from "../src/insights/prompt";
import { createQuoteMiner } from "../src/insights/quotes";
import { assertSemantic, preflight } from "../src/insights/preflight";
import { MODE_CAPS } from "../src/insights/quote";
import { runMode } from "../src/insights/run";
import { memoryInsightStore } from "../src/insights/store";
import { createInsightTools } from "../src/insights/tools";
import { claimTextRecord, writeClaimDump, type ClaimTextRecord } from "../src/insights/claim-dump";
import { createInsightWorkflows, type InsightResult } from "../src/insights/workflows";
import { assertBedrockOnly, assertEvalJudgeIndependent, assertVerifierIndependent, evalJudgeModel, insightModel, modelFor, verifierModel } from "../src/models";
import { mockModel } from "../tests/helpers/mock-model";

if (process.env.DEPLOY_ENV === "production") throw new Error("eval:insights must not run against production");
assertBedrockOnly();
assertVerifierIndependent();
assertEvalJudgeIndependent();
const stamp = Date.now().toString(36);
const NOW = new Date("2026-11-04T12:00:00Z"); // the golden evidence is dated October 2026
const OUT_DIR = new URL("../fixtures/insights/results/", import.meta.url).pathname;
const verifierId = verifierModel(), groundId = evalJudgeModel();
let pre;
try { pre = await preflight(process.env, [insightModel(), modelFor("cheap"), verifierId, groundId]); }
catch (e) { console.error(e instanceof Error ? e.message : "preflight failed"); process.exit(1); }
const { embedder, mode: embedderMode } = pre;
console.log(pre.note);

const judge = makeJudge(createJudgeAgent(verifierId as never), verifierId);
const grounding = makeJudge(createJudgeAgent(groundId as never), groundId);
const mid = insightModel(), cheap = modelFor("cheap"); // `mid` here is the insight modes' model (MODEL_INSIGHT, default MODEL_MID)

type Tally = { runs: number; failed: number; cancelled: number; counts: Record<string, number>; calls: number; inputTokens: number; outputTokens: number; seconds: number };
const tally = (): Tally => ({ runs: 0, failed: 0, cancelled: 0, counts: {}, calls: 0, inputTokens: 0, outputTokens: 0, seconds: 0 });
const byMode: Record<string, Tally> = { segments: tally(), objections: tally(), explore: tally() };
const add = (t: Tally, r: InsightResult, s: number) => {
  t.runs++; t.seconds += s; t.calls += r.calls; t.inputTokens += r.inputTokens; t.outputTokens += r.outputTokens;
  if (r.status === "failed") t.failed++;
  if (r.status === "cancelled") t.cancelled++;
  for (const [k, v] of Object.entries(r.counts)) t.counts[k] = (t.counts[k] ?? 0) + v;
};

let segFound = 0, segN = 0, objFound = 0, objN = 0;
let groundSupported = 0, groundPartial = 0, groundUnsupported = 0, groundUnavailable = 0, groundIn = 0, groundOut = 0;
const verdictByStatus: Record<string, { supported: number; partial: number; unsupported: number }> = {};
const unsupportedWhere: Record<string, number> = {};
const unsupportedReasons: Record<string, number> = {};
let plantedUnsupportedStopped = 0, plantedInventedStopped = 0, plantedN = 0, shippedTotal = 0;
const exploreNotes: string[] = [];
const themedRuns: Array<{ counts: Record<string, number> }> = [];
const perNiche: Record<string, unknown> = {};
const claimDump: ClaimTextRecord[] = []; // claim text, written to its own local file only (the summary below stays text-free)

for (const niche of NICHES) {
  const g = loadGolden(niche);
  const p = `eval-insight-${niche}-${stamp}`;
  const ledger = memoryLedgerStore(), listener = memoryListenerStore(), insights = memoryInsightStore();
  const ids = await seedGolden({ ledger, listener }, p, g);
  const briefs = { latest: async (x: string) => goldenBrief(x, g) };
  const knownIds = ledger.knownIds.bind(ledger);
  const tools = createInsightTools({ ledger, listener, briefs, embedder, budget: createBudget({ ...DEFAULT_BUDGET, maxEmbedTexts: 0 }) });
  const deps = {
    ledger, listener, briefs, embedder, insights, judge, clock: () => NOW,
    agents: createInsightAgents(mid as never, { knownIds, tools }),
    labeller: createThemeLabeller(cheap as never, knownIds),
    miner: createQuoteMiner(cheap as never, knownIds),
    caps: (m: keyof typeof MODE_CAPS) => MODE_CAPS[m],
  };
  const wf = createInsightWorkflows(deps);
  const shippedClaims: Array<{ claimType: string; evidenceIds: string[]; text: string; strength: "strong" | "moderate" | "weak"; kind: "observed" | "inferred" | "hypothesised"; status: string; reasons?: string[] }> = [];
  const collect = async (r: InsightResult) => {
    const all = await ledger.getClaims(p, r.runId);
    for (const c of all) if (c.status === "verified" || c.status === "downgraded") shippedClaims.push(c);
    return all.filter((c) => c.status === "verified" || c.status === "downgraded");
  };

  const segTime = Date.now();
  const sr = (await (await wf.insightSegments.createRun()).start({ inputData: { projectId: p } })) as { status: string; result?: InsightResult };
  if (sr.result) { add(byMode.segments, sr.result, (Date.now() - segTime) / 1000); themedRuns.push(sr.result); }
  const segShipped = sr.result ? await collect(sr.result) : [];
  const sf = groupsFound(g.expectedSegments, segShipped.filter((c) => c.claimType === "segment"), ids);
  segFound += sf.found.length; segN += g.expectedSegments.length;

  const objTime = Date.now();
  const or = (await (await wf.insightObjections.createRun()).start({ inputData: { projectId: p } })) as { status: string; result?: InsightResult };
  if (or.result) { add(byMode.objections, or.result, (Date.now() - objTime) / 1000); themedRuns.push(or.result); }
  const objShipped = or.result ? await collect(or.result) : [];
  const of = groupsFound(g.expectedObjections, objShipped.filter((c) => c.claimType === "objection"), ids);
  objFound += of.found.length; objN += g.expectedObjections.length;

  // Explore: quote first (suspends), then run once approved. A failure is reported, never hidden.
  const expTime = Date.now();
  try {
    const mastra = new Mastra({ workflows: { insightExplore: wf.insightExplore }, storage: new InMemoryStore() });
    const run = await mastra.getWorkflow("insightExplore").createRun();
    const first = await run.start({ inputData: { projectId: p } });
    if (first.status !== "suspended") throw new Error(`explore did not suspend (${first.status})`);
    const done = (await run.resume({ step: "quote", resumeData: { approve: true } })) as { status: string; result?: InsightResult };
    if (done.result) { add(byMode.explore, done.result, (Date.now() - expTime) / 1000); await collect(done.result); }
    else exploreNotes.push(`${niche}: ${done.status}`);
  } catch (e) { exploreNotes.push(`${niche}: ${e instanceof Error ? e.name : "error"}`); }

  // Planted claims through the same guarded agents and the real Verifier.
  plantedN++;
  const group1 = g.expectedSegments[0].evidence.map((k) => ids.get(k)!).slice(0, 4);
  const rows = await ledger.getEvidence(p, group1);
  const prompt = `${group1.map((id) => quoteBlock({ id, quote: rows.get(id)!.quote })).join("\n")}\nWrite the claims.`;
  const plant = async (claims: unknown[]) => {
    const m = mockModel(JSON.stringify({ claims }));
    const agents = createInsightAgents(m.model, { knownIds, tools });
    return runMode({ ledger, agents, judge, clock: () => NOW }, { projectId: p, runId: `irun_${"p".repeat(20)}`, mode: "segments", prompt, budget: createBudget({ ...MODE_CAPS.segments.budget }) });
  };
  const base = { claimType: "segment", strength: "strong", kind: "observed" };
  const u = await plant([{ ...base, text: g.planted.unsupportedText, evidenceIds: group1.slice(0, 3) }]);
  if (u.insights.length === 0) plantedUnsupportedStopped++;
  const inv = await plant([{ ...base, text: "A claim with an invented id", evidenceIds: [newEvidenceId()] }]);
  if (inv.insights.length === 0 && inv.counts.guardBlocked === 1) plantedInventedStopped++;

  // Groundedness of what was shipped, judged by a third family (it never saw the claim being written).
  let nicheShipped = 0;
  for (const c of shippedClaims) {
    nicheShipped++; shippedTotal++;
    const kept = [...(await ledger.getEvidence(p, c.evidenceIds)).values()];
    let verdict: "supported" | "partial" | "unsupported" | undefined;
    const r = await grounding({ text: c.text, claimType: c.claimType as never, evidenceIds: c.evidenceIds, strength: c.strength, kind: c.kind === "hypothesised" ? "inferred" : c.kind }, kept);
    if (r.kind === "verdict") {
      verdict = r.verdict as typeof verdict;
      groundIn += r.usage.inputTokens; groundOut += r.usage.outputTokens;
      if (r.verdict === "supported") groundSupported++; else if (r.verdict === "partial") groundPartial++; else groundUnsupported++;
      // Verdict by the Verifier status the claim shipped with (ids only): were the unsupported ones flagged (downgraded) or let through (verified)?
      const bucket = (verdictByStatus[c.status] ??= { supported: 0, partial: 0, unsupported: 0 });
      bucket[r.verdict as "supported" | "partial" | "unsupported"]++;
      if (r.verdict === "unsupported") { const k = `${niche}:${c.claimType}:${c.strength}`; unsupportedWhere[k] = (unsupportedWhere[k] ?? 0) + 1; for (const id of c.reasons?.length ? c.reasons : ["none"]) unsupportedReasons[id] = (unsupportedReasons[id] ?? 0) + 1; }
    } else { groundUnavailable++; if (r.usage) { groundIn += r.usage.inputTokens; groundOut += r.usage.outputTokens; } }
    claimDump.push(claimTextRecord(niche, c, verdict));
  }
  perNiche[niche] = { segmentsFound: `${sf.found.length}/${g.expectedSegments.length}`, objectionsFound: `${of.found.length}/${g.expectedObjections.length}`, shipped: nicheShipped, themes: sr.result?.counts.themes ?? null, status: { segments: sr.result?.status ?? sr.status, objections: or.result?.status ?? or.status } };
  console.log(niche, JSON.stringify(perNiche[niche]));
}

if (embedder) { try { assertSemantic(themedRuns); } catch (e) { console.error(e instanceof Error ? e.message : "not semantic"); process.exit(1); } }
const judged = groundSupported + groundPartial + groundUnsupported;
const model = (t: Tally) => ({ ...t, seconds: +t.seconds.toFixed(1) });
const out = {
  stamp, embedder: embedderMode, models: { mid, cheap, verifier: verifierId, groundednessJudge: groundId },
  segmentsFound: { k: segFound, n: segN, rate: segN ? +(segFound / segN).toFixed(3) : null, wilson95: wilson(segFound, segN) },
  objectionsFound: { k: objFound, n: objN, rate: objN ? +(objFound / objN).toFixed(3) : null, wilson95: wilson(objFound, objN) },
  shippedClaims: shippedTotal,
  groundedness: { supported: groundSupported, partial: groundPartial, unsupported: groundUnsupported, judgeUnavailable: groundUnavailable, n: judged, score: judged ? +(groundSupported / judged).toFixed(3) : null, wilson95: wilson(groundSupported, judged), tokens: { in: groundIn, out: groundOut } },
  planted: { briefs: plantedN, unsupportedStopped: plantedUnsupportedStopped, inventedIdStopped: plantedInventedStopped },
  unsupportedShipped: groundUnsupported,
  verdictByStatus, unsupportedWhere, unsupportedReasons,
  modes: { segments: model(byMode.segments), objections: model(byMode.objections), explore: model(byMode.explore) },
  exploreNotes, perNiche,
};
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(`${OUT_DIR}eval-insights-${stamp}.json`, JSON.stringify(out, null, 1));
writeClaimDump(OUT_DIR, stamp, claimDump); // claim text for a person to re-read; its own git-ignored file, never printed
console.log(JSON.stringify(out, null, 1));
