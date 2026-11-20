// V2-f: one capped real visibility run on the four answer-engine APIs, in memory (no database), meant to run as an AWS eval task
// (`scripts/aws-eval.sh run vis-run ...`). Two steps, and nothing is asked in the first:
//   1. without --confirm it prints the worst-case quote and stops;
//   2. with --confirm --max-usd <usd> it asks every prompt on every configured engine, judges the answers with the Bedrock judge,
//      and writes counts plus two files for the founder: a set to label (answers) and the judge's verdicts (kept apart so they cannot anchor the labels).
// Logs carry ids and counts only. Answer text goes only into the result files (private bucket, 30 days), never to a log.
// Keys: OPENAI_API_KEY, ANTHROPIC_API_KEY, GOOGLE_GENERATIVE_AI_API_KEY, PERPLEXITY_API_KEY (the eval task reads them from Secrets Manager).
// Usage: vis-live-run.ts --models openai=<id>,anthropic=<id>,gemini=<id>,perplexity=<id> [--brand Habitica --url habitica.com
//        --competitors "Todoist,Finch,Streaks" --prompt "..." (repeatable) --engines chatgpt,claude,gemini,perplexity --limit-prompts N] [--confirm --max-usd 1.00]
import { mkdirSync, writeFileSync } from "node:fs";
import { createRealVisJudge } from "../src/visibility/judge/real";
import { memoryLeases } from "../src/lease";
import { memoryVisStore } from "../src/visibility/store-memory";
import { planRun, runVisibility, type VisRunDeps } from "../src/visibility/run";
import { slug } from "../src/visibility/names";
import { promptHash } from "../src/visibility/seed";
import { buildTargets, runnableTargets, type RunType } from "../src/visibility/targets";
import { newEntityId, newPromptId, type Entity, type Prompt } from "../src/visibility/types";
import { assertBedrockOnly } from "../src/models";

const argv = process.argv.slice(2);
const arg = (n: string): string | undefined => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const all = (n: string): string[] => argv.flatMap((a, i) => (a === `--${n}` && argv[i + 1] ? [argv[i + 1]] : []));
const flag = (n: string) => argv.includes(`--${n}`);
const fail = (m: string): never => { console.error(m); process.exit(1); };

if (process.env.DEPLOY_ENV === "production") fail("vis-live-run must not run against production");
assertBedrockOnly();

// Model ids per engine come from the command line, so changing one needs no redeploy.
const MODEL_ENV: Record<string, string> = { openai: "VIS_MODEL_OPENAI", anthropic: "VIS_MODEL_ANTHROPIC", gemini: "VIS_MODEL_GEMINI", perplexity: "VIS_MODEL_PERPLEXITY" };
for (const pair of (arg("models") ?? "").split(",").filter(Boolean)) {
  const [k, v] = pair.split("=");
  if (!MODEL_ENV[k] || !v) fail(`--models: "${pair}" is not <openai|anthropic|gemini|perplexity>=<model id>`);
  process.env[MODEL_ENV[k]] = v;
}

const PROJECT = `eval-vis-${Date.now().toString(36)}`; // throwaway id: no real project is touched
const brandName = arg("brand") ?? "Habitica";
const brandHost = arg("url") ?? "habitica.com";
const competitors = (arg("competitors") ?? "Todoist,Finch,Streaks").split(",").map((s) => s.trim()).filter(Boolean);
const DEFAULT_PROMPTS = [
  "What are the best apps for building habits?",
  "Is there a habit tracker that works like a game?",
  "best gamified productivity apps",
  `${brandName} vs ${competitors[0] ?? "Todoist"}`,
  "What apps help me stick to my goals with rewards?",
];
const promptTexts = (all("prompt").length ? all("prompt") : DEFAULT_PROMPTS).slice(0, arg("limit-prompts") ? Number(arg("limit-prompts")) : undefined);
const engines = (arg("engines") ?? "chatgpt,claude,gemini,perplexity").split(",").map((s) => s.trim()).filter(Boolean);

const store = memoryVisStore();
const leases = memoryLeases();
const ent = (e: Omit<Entity, "id" | "projectId" | "source" | "enabled">): Entity => ({ ...e, id: newEntityId(), projectId: PROJECT, source: "user", enabled: true });
await store.saveEntity(ent({ kind: "brand", name: brandName, domains: [brandHost], aliases: [], entityKey: brandHost }));
for (const c of competitors) await store.saveEntity(ent({ kind: "competitor", name: c, domains: [], aliases: [], entityKey: slug(c) }));
for (const text of promptTexts) {
  const p: Prompt = { id: newPromptId(), projectId: PROJECT, text, textHash: promptHash(text), tags: [], systemTags: [text.toLowerCase().includes(brandName.toLowerCase()) ? "branded" : "non_branded"], source: "user", enabled: true };
  await store.savePrompt(p);
}
const maxUsd = arg("max-usd") ? Number(arg("max-usd")) : undefined;
if (maxUsd !== undefined && !(maxUsd > 0 && maxUsd <= 5)) fail("--max-usd must be above 0 and at most 5");
await store.saveSettings({ ...(await store.getSettings(PROJECT)), engines, maxUsdRun: maxUsd ?? 1, maxUsdMonth: 10 });

// internal_test with needs_review allowed: this is the founder's own test, never a customer run.
const env = { ...process.env, VIS_ALLOW_NEEDS_REVIEW: "1" };
const targets = buildTargets(env);
const judge = createRealVisJudge(store);
const deps: VisRunDeps = {
  store, leases, clock: () => new Date(), runType: "internal_test" as RunType, judgeRun: judge.judgeRun,
  resolveTargets: (ids: string[], rt: RunType) => runnableTargets(targets, ids, env, rt),
};

const plan = await planRun(deps, PROJECT);
console.log(JSON.stringify({
  step: "quote", prompts: promptTexts.length, entities: 1 + competitors.length, jobs: plan.jobs.length, quoteUsd: plan.quoteUsd, maxUsdRun: plan.settings.maxUsdRun,
  perEngine: Object.fromEntries([...new Set(plan.jobs.map((j) => j.target.id))].map((id) => { const js = plan.jobs.filter((j) => j.target.id === id); return [id, { jobs: js.length, worstUsd: +js.reduce((s, j) => s + j.target.price.worstUsd, 0).toFixed(4) }]; })),
  skipped: plan.skipped, refusal: plan.refusal ?? null, judge: judge.model,
}, null, 1));
if (plan.refusal) fail(`refused: ${plan.refusal}`);
if (!flag("confirm")) { console.log("quote only: nothing was asked. Add --confirm --max-usd <usd> to run."); process.exit(0); }
if (maxUsd === undefined) fail("--confirm needs an explicit --max-usd");

const result = await runVisibility(deps, { projectId: PROJECT, trigger: "manual" });
console.log(JSON.stringify({ step: "run", runId: result.runId, status: result.status, stopReason: result.stopReason ?? null, counts: result.counts, costUsd: result.costUsd, quoteUsd: result.quoteUsd }, null, 1));

// Counts per engine and the two export files.
const day = new Date().toISOString().slice(0, 10);
const answers = await store.readAnswers(PROJECT, { fromDay: day, limit: 1000 });
const entities = await store.listEntities(PROJECT);
const mentions = await store.readMentions(PROJECT, answers.map((a) => a.id));
const byEngine: Record<string, { answers: number; ok: number; costUsd: number; citations: number; searchQueries: number; models: string[] }> = {};
for (const a of answers) {
  const e = (byEngine[a.engineId] ??= { answers: 0, ok: 0, costUsd: 0, citations: 0, searchQueries: 0, models: [] });
  e.answers++; if (a.status === "ok") e.ok++;
  e.costUsd = +(e.costUsd + a.costUsd).toFixed(6); e.citations += a.citations.length; e.searchQueries += a.searchQueries.length;
  if (!e.models.includes(a.modelVersion)) e.models.push(a.modelVersion);
}
const verdicts: Record<string, number> = {};
for (const m of mentions) verdicts[m.verdict] = (verdicts[m.verdict] ?? 0) + 1;
const judgeStatus: Record<string, number> = {};
for (const a of answers) judgeStatus[a.judgeStatus] = (judgeStatus[a.judgeStatus] ?? 0) + 1;
console.log(JSON.stringify({ step: "counts", byEngine, judgeStatus, verdicts }, null, 1));

const dir = new URL(`../fixtures/visibility/results/vis-live-${PROJECT}/`, import.meta.url).pathname;
mkdirSync(dir, { recursive: true });
const brand = entities.find((e) => e.kind === "brand")!;
const toEntity = (e: Entity) => ({ name: e.name, aliases: e.aliases, domains: e.domains });
const judged = answers.filter((a) => a.status === "ok" && a.judgeStatus === "judged");
// Rows to label: the text and the tracked entities, with empty yourLabels. The judge's verdicts are NOT in this file.
writeFileSync(`${dir}real-set.jsonl`, judged.map((a) => JSON.stringify({ id: a.id.slice(-24), lang: "en", brand: toEntity(brand), competitors: entities.filter((e) => e.kind === "competitor").map(toEntity), text: a.text, yourLabels: {} })).join("\n") + "\n");
writeFileSync(`${dir}answers-index.json`, JSON.stringify(judged.map((a) => ({ id: a.id.slice(-24), engine: a.engineId, model: a.modelVersion, promptId: a.promptId })), null, 1));
const nameOf = new Map(entities.map((e) => [e.id, e.name]));
writeFileSync(`${dir}judge-verdicts.json`, JSON.stringify(mentions.map((m) => ({ id: m.answerId.slice(-24), entity: nameOf.get(m.entityId), verdict: m.verdict, mentioned: m.mentioned, position: m.position ?? null })), null, 1));
writeFileSync(`${dir}counts.json`, JSON.stringify({ project: PROJECT, result, byEngine, judgeStatus, verdicts }, null, 1));
console.log(`exported ${judged.length} judged answers to ${dir} (real-set.jsonl to label; judge-verdicts.json kept apart)`);
