// Brick 5c live eval: the Linkup source on four niche Briefs, plus company enrichment of the Briefs' competitors.
// Local and on demand only. Without --run it prints the cost estimate and stops. With --run it spends real money (ceiling: LINKUP_EVAL_MAX_USD, default 3.00 total,
// LISTENER_MAX_USD per run, default 0.50). Memory stores only: no fetched text is written to any database. Prints counts and rates only:
// never titles, URLs, domains or page text, never the key. INTERNAL TESTING: Linkup's terms (flag 2a) and every site's terms are open;
// stored text is not committed or put in reports. The Briefs come from a gitignored local file (fixtures/linkup/briefs.local.json).
// Usage: set -a; . ../.env; set +a; npm run eval:linkup            (dry run)
//        set -a; . ../.env; set +a; npm run eval:linkup -- --run
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { emptyBrief, type Brief } from "../src/brief/schema";
import { createEnrichAgent, makeExtract } from "../src/enrich/extract";
import { enrichCompetitors, memoryEnrichCache, type EnrichResult } from "../src/enrich/company";
import { memoryLedgerStore } from "../src/ledger/store";
import { createLinkupClient, linkupKeyFromEnv } from "../src/linkup/client";
import { assertWithinCeiling, countSearches, estimateEnrichment, estimateRun, sumEstimates, type Estimate } from "../src/linkup/estimate";
import { pricesFromEnv } from "../src/linkup/prices";
import { budgetFromEnv, createBudget, type Budget } from "../src/listener/budget";
import { createClassifierAgent, makeClassify, toBuyerStage } from "../src/listener/classifier";
import { buildQueries } from "../src/listener/query";
import { runListener } from "../src/listener/run";
import { loadDomains } from "../src/listener/sources/domains";
import { linkupAdapter } from "../src/listener/sources/linkup";
import { memoryListenerStore } from "../src/listener/store";
import type { ListenerDeps } from "../src/listener/state";
import { requireModelKeys } from "../src/insights/preflight";
import { assertVerifierIndependent, enrichModel, modelFor } from "../src/models";

const env = process.env;
const fail = (msg: string): never => { console.error(msg); process.exit(1); };
if (env.DEPLOY_ENV === "production") fail("eval:linkup must not run against production");
const key = linkupKeyFromEnv(env) ?? fail("LINKUP_API_KEY is not set: Linkup source off");
const classifierModel = modelFor("cheap", env), extractModel = enrichModel(env);
try { requireModelKeys([classifierModel, extractModel], env); assertVerifierIndependent(env); } catch (e) { fail(String((e as Error).message)); }
const RUN = process.argv.includes("--run");
const CEILING = Number(env.LINKUP_EVAL_MAX_USD ?? "3");
if (!Number.isFinite(CEILING) || CEILING <= 0) fail("LINKUP_EVAL_MAX_USD must be a number above 0");
const PER_PROMPT = 5; // queries per source and community
const FILE = new URL("../fixtures/linkup/briefs.local.json", import.meta.url).pathname;
if (!existsSync(FILE)) fail("fixtures/linkup/briefs.local.json is missing (gitignored local file with the four niche Briefs)");
type Local = { niche: string; problem: string; audience: string; keywords: string[]; communities: string[]; negatives: string[]; competitors: string[] };
const locals = JSON.parse(readFileSync(FILE, "utf8")) as Local[];
const f = <T,>(value: T) => ({ status: "observed" as const, value, quote: "local" });
const briefOf = (projectId: string, b: Local): Brief => ({
  ...emptyBrief({ projectId, createdBy: "site" }), problem: f(b.problem), audience: f(b.audience), keywords: f(b.keywords),
  targetCommunities: f(b.communities), negativeKeywords: f(b.negatives), competitors: f(b.competitors),
});
const TYPES = ["forum", "community", "review", "news"] as const;
const prices = pricesFromEnv(env);
const { budget: caps, price } = budgetFromEnv(env);
const domains = loadDomains();
const stamp = Date.now().toString(36);

// ---------- estimate ----------
const parts: Estimate[] = [];
console.log(`Linkup live eval (internal testing). Mode: ${RUN ? "RUN" : "dry run"}. Per-run ceiling $${caps.maxUsd.toFixed(2)}, eval ceiling $${CEILING.toFixed(2)}, ${PER_PROMPT} queries per source and community.`);
for (const b of locals) {
  const { queries } = buildQueries(briefOf("dry", b), { perSource: PER_PROMPT, plain: true });
  const searches = countSearches(queries, [...TYPES]);
  const run = estimateRun({ searches, typicalFetches: 25, maxFetches: 60, maxUsd: caps.maxUsd, prices });
  const enr = estimateEnrichment(b.competitors.length, prices);
  parts.push(run, enr);
  console.log(`${b.niche.padEnd(9)} queries ${String(queries.length).padStart(2)}  searches ${String(searches).padStart(2)}  listener typical $${run.typicalUsd.toFixed(3)} worst $${run.worstUsd.toFixed(3)}  enrichment (${b.competitors.length} companies) typical $${enr.typicalUsd.toFixed(3)} worst $${enr.worstUsd.toFixed(3)}`);
}
const total = sumEstimates(parts);
console.log(`TOTAL estimate: typical $${total.typicalUsd.toFixed(2)}, worst case $${total.worstUsd.toFixed(2)} (searches alone $${total.searchUsd.toFixed(2)}). Prices: search $${prices.search_standard}, fetch $${prices.fetch_standard}-$${prices.fetch_pro_js}.`);
try { assertWithinCeiling(total, CEILING); } catch (e) { fail(String((e as Error).message)); }
if (!RUN) { console.log("Dry run only. Nothing was called. Re-run with --run to spend, after you confirm the estimate."); process.exit(0); }

// ---------- run ----------
const HUGE = { maxModelCalls: 1e6, maxInputTokens: 1e9, maxOutputTokens: 1e9, maxPages: 1e6, maxPaidCalls: 1e6, maxEmbedTexts: 1e6 };
const parent: Budget = createBudget({ ...HUGE, maxUsd: CEILING });
const client = createLinkupClient({ key, prices });
const classify = makeClassify(createClassifierAgent(classifierModel), classifierModel);
const extract = makeExtract(createEnrichAgent(extractModel));
const clock = () => new Date();
const t0 = Date.now();

type Row = Record<string, number>;
const perType: Record<string, Row> = {};
const add = (type: string, k: string, n = 1): void => { (perType[type] ??= {})[k] = ((perType[type] ??= {})[k] ?? 0) + n; };
const totals = { calls: 0, inputTokens: 0, outputTokens: 0, evidence: 0, classified: 0, runStatus: {} as Record<string, number> };
const enrichTotals = { companies: 0, kept: 0, dropped: {} as Record<string, number>, statuses: {} as Record<string, number>, modelCalls: 0, inputTokens: 0, outputTokens: 0 };
const COUNT_KEYS = ["hits", "uniqueHits", "hitDated", "newPosts", "ageUnknown", "staleBeforeFetch", "staleAfterFetch", "pagesRead", "blocked", "notFound", "duplicates", "nearDuplicates", "offAllowlist", "queries", "fetchFailed", "fetchFailed:transient", "fetchFailed:bad_request", "fetchFailed:blocked", "queryFailed"];

for (const b of locals) {
  const projectId = `eval-linkup-${b.niche}-${stamp}`;
  const brief = briefOf(projectId, b);
  const store = memoryListenerStore(), ledger = memoryLedgerStore();
  const deps: ListenerDeps = {
    adapters: TYPES.map((type) => linkupAdapter({ client, domains, type, clock })), store, ledger, classify, classifierModel,
    briefs: { latest: async () => brief }, clock, budget: caps, price, parentBudget: parent, queriesPerSource: PER_PROMPT, plainQueries: true, maxSearchPages: 1,
  };
  const out = await runListener(deps, projectId);
  if (out.kind !== "finished") { console.log(`${b.niche}: run ${out.kind}`); continue; }
  const r = out.run;
  totals.runStatus[`${r.status}${r.stopReason ? `:${r.stopReason}` : ""}`] = (totals.runStatus[`${r.status}${r.stopReason ? `:${r.stopReason}` : ""}`] ?? 0) + 1;
  totals.calls += r.calls; totals.inputTokens += r.inputTokens; totals.outputTokens += r.outputTokens;
  totals.evidence += r.counts.evidence ?? 0; totals.classified += r.counts.classified ?? 0;
  for (const type of TYPES) for (const k of COUNT_KEYS) add(type, k, r.counts[`${k}@linkup:${type}`] ?? 0);
  for (const s of await store.signals(projectId, { limit: 200 })) {
    const post = await store.getPost(projectId, s.postId);
    if (!post) continue;
    const type = post.source.replace("linkup:", "");
    add(type, toBuyerStage({ reason: s.reason, label: s.label, intentStrength: s.intentStrength, fit: s.fit, quote: "" }));
    if (s.fit && toBuyerStage({ reason: s.reason, label: s.label, intentStrength: s.intentStrength, fit: s.fit, quote: "" }) === "P1") add(type, "P1fit");
  }

  const enrichBudget = createBudget({ ...caps, maxModelCalls: 60, maxPaidCalls: 100, maxPages: 100 }, undefined, parent);
  const results: EnrichResult[] = await enrichCompetitors({ client, domains, ledger, cache: memoryEnrichCache(), extract, budget: enrichBudget, clock, model: extractModel }, projectId, brief);
  enrichTotals.companies += results.length;
  for (const e of results) {
    enrichTotals.statuses[e.status] = (enrichTotals.statuses[e.status] ?? 0) + 1;
    enrichTotals.kept += e.counts.kept ?? 0;
    for (const [k, n] of Object.entries(e.counts)) if (k.startsWith("dropped:")) enrichTotals.dropped[k] = (enrichTotals.dropped[k] ?? 0) + n;
  }
  const es = enrichBudget.spent();
  enrichTotals.modelCalls += es.modelCalls; enrichTotals.inputTokens += es.inputTokens; enrichTotals.outputTokens += es.outputTokens;
  console.log(`${b.niche}: run ${r.status}${r.stopReason ? ` (${r.stopReason})` : ""}, enrichment ${results.length} companies`);
}

// ---------- report (counts and rates only) ----------
const seconds = Math.round((Date.now() - t0) / 1000);
const spentUsd = parent.spent().paidUsd;
const pct = (a: number, b: number): string => (b > 0 ? `${((100 * a) / b).toFixed(0)}%` : "n/a");
console.log("\nPer source type (all four Briefs together):");
const rows = TYPES.map((t) => ({ type: t as string, row: (perType[t] ?? {}) as Row }));
for (const r of rows) {
  const g = (k: string): number => r.row[k] ?? 0;
  const fresh = Math.max(0, g("newPosts") - g("ageUnknown"));
  console.log(`${r.type.padEnd(9)} hits ${g("hits")} unique ${g("uniqueHits")} dated ${g("hitDated")} (${pct(g("hitDated"), g("hits"))}) | fresh<14d ${fresh} staleBefore ${g("staleBeforeFetch")} staleAfter ${g("staleAfterFetch")} unknown ${g("ageUnknown")} | fetched ok ${g("pagesRead")} blocked ${g("blocked")} notFound ${g("notFound")} | fetchFailed ${g("fetchFailed")} (transient ${g("fetchFailed:transient")}, bad_request ${g("fetchFailed:bad_request")}) | dup ${g("duplicates")} near ${g("nearDuplicates")} offList ${g("offAllowlist")} | P1 ${g("P1")} (fit ${g("P1fit")}) P2 ${g("P2")} No ${g("No")}`);
}
const community: Row = rows.find((r) => r.type === "community")?.row ?? {};
console.log(`\nComparison with 2026-11-03 (Reddit only: 3 of 19 fetched threads under 14 days old, none a lead): community sources now ${Math.max(0, (community.newPosts ?? 0) - (community.ageUnknown ?? 0))} fresh of ${community.pagesRead ?? 0} fetched, P1 ${community.P1 ?? 0} (with fit ${community.P1fit ?? 0}).`);
console.log(`Run outcomes: ${JSON.stringify(totals.runStatus)}. Classified ${totals.classified}, evidence rows ${totals.evidence}.`);
console.log(`Enrichment: companies tried ${enrichTotals.companies} ${JSON.stringify(enrichTotals.statuses)}, facts kept ${enrichTotals.kept}, dropped by the checks ${JSON.stringify(enrichTotals.dropped)}.`);
console.log(`Calls (paid + classifier) ${totals.calls}; tokens: classifier ${totals.inputTokens} in / ${totals.outputTokens} out, enrichment ${enrichTotals.inputTokens} in / ${enrichTotals.outputTokens} out (${enrichTotals.modelCalls} calls); Linkup spend $${spentUsd.toFixed(3)} vs estimate typical $${total.typicalUsd.toFixed(2)} / worst $${total.worstUsd.toFixed(2)}; ${seconds} s.`);
console.log("Internal testing. Linkup terms (flag 2a) and per-site terms are open; stored text is not committed or put in reports.");

const outDir = new URL("../fixtures/linkup/results/", import.meta.url).pathname;
mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}eval-linkup-${stamp}.json`, JSON.stringify({ stamp, perType, totals, enrichTotals, spentUsd, estimate: total, seconds, models: { classifierModel, extractModel } }, null, 2));
