import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Agent } from "@mastra/core/agent";
import { createScorer, notScorable, runEvals } from "@mastra/core/evals";
import type { MastraModelConfig } from "@mastra/core/llm";
import { Mastra } from "@mastra/core/mastra";
import { RequestContext } from "@mastra/core/request-context";
import { InMemoryStore } from "@mastra/core/storage";
import { z } from "zod";
import { FREE_EVAL_LABEL, startEvalRun, withProvenance } from "../evals/free-label";
import { assertFreeOnly, freeChain, isFreeMode, trainingProvidersAllowed } from "../free-models";
import { promptFingerprint } from "../gate/fingerprint";
import { RUN_METER_KEY, newMeter } from "../insights/budget-guard";
import { requireModelKeys } from "../insights/preflight";
import { DEFAULT_BUDGET, createBudget } from "../listener/budget";
import { wilson } from "../listener/stats";
import { assertBedrockOnly, assertFreeChainsIndependent, routerModel } from "../models";
import { ROUTER_AGENT_ID, ROUTER_OUTPUT_CAP, RouteChoiceSchema, buildRouterPrompt, createRouterAgent, routerAgentModel } from "./choose";
import { frozenAsks, type FrozenAsk } from "./eval";
import { ROUTE_IDS, type RouteId } from "./keywords";

/**
 * Founder chat step 6, live mode (founder decision 2026-11-25): the 50 frozen asks go to the router's real stage 3 model through runEvals,
 * with the agent resolved from a Mastra instance (mastra.getAgent), never an imported object. The only scorer is a deterministic Quick Check:
 * the answer must be exactly the expected widget id or "none". No judge model: the router's output is an enum checked in code (#262 lets the
 * router share a family with any role but the Verifier, asserted at the start). Prints counts and ids only, never ask text.
 */
type Env = Record<string, string | undefined>;
export type Predicted = RouteId | "fallback" | "tripwire" | "budget";

export const ROUTER_EXACT_ID = "router-exact-id";
/** A fallback must never score as a correct "none", so the live run uses a value outside the enum (it fails the schema and scores 0). */
export const FALLBACK_SENTINEL = "__fallback__";
/** Groq's free plan allows 30 requests a minute; one call every 2.1 s stays under it (OpenRouter `:free` is 50 a day for the account). */
export const DEFAULT_PACE_MS = 2_100;

/** Same structured output as makeChoose (choose.ts), except the fallback value, so the eval measures the call production makes. */
export const LIVE_STRUCTURED_OUTPUT = {
  schema: RouteChoiceSchema,
  jsonPromptInjection: true,
  errorStrategy: "fallback" as const,
  fallbackValue: { widgetId: FALLBACK_SENTINEL } as unknown as z.infer<typeof RouteChoiceSchema>,
};

/** Same caps as makeChoose's one-call budget: at most one small model call per ask. */
const oneCall = () => createBudget({ ...DEFAULT_BUDGET, maxModelCalls: 1, maxInputTokens: 4_000, maxOutputTokens: ROUTER_OUTPUT_CAP });

const RouteIdSchema = z.enum(ROUTE_IDS);
type Msg = { role?: string; content?: { metadata?: { structuredOutput?: unknown } } };

/** The widget id the model returned, read from the structured output the agent stored on its reply. Null when there is none or it is off the enum. */
export function pickedId(output: unknown): RouteId | null {
  const msgs = Array.isArray(output) ? (output as Msg[]) : [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const so = msgs[i]?.content?.metadata?.structuredOutput;
    if (so === undefined) continue;
    const parsed = RouteChoiceSchema.safeParse(so);
    return parsed.success ? parsed.data.widgetId : null;
  }
  return null;
}

/** Quick Check: 1 when the answer is exactly the expected id (or "none"), 0 otherwise. Not scorable without an expected label. */
export const routerExactScorer = createScorer({
  id: ROUTER_EXACT_ID,
  description: "The router's answer is exactly the expected widget id or none (deterministic, no judge)",
  type: "agent",
})
  .preprocess(({ run }) => {
    const expected = RouteIdSchema.safeParse(run.groundTruth);
    if (!expected.success) return notScorable("no expected widget id");
    return { expected: expected.data, got: pickedId(run.output) };
  })
  .generateScore(({ results }) => {
    const r = results.preprocessStepResult as { expected: RouteId; got: RouteId | null };
    return r.got !== null && r.got === r.expected ? 1 : 0;
  });

/** What the router decided for one ask, with the same mapping as makeChoose: a tripwire, a fallback, or the widget id. */
export function predictedOf(res: { tripwire?: { metadata?: unknown }; object?: unknown; usedFallbackValue?: boolean } | undefined): Predicted {
  if (res?.tripwire) return (res.tripwire.metadata as { rule?: string } | undefined)?.rule === "budget" ? "budget" : "tripwire";
  const parsed = RouteChoiceSchema.safeParse(res?.object);
  if (res?.usedFallbackValue || !parsed.success) return "fallback";
  return parsed.data.widgetId;
}

export type LiveItem = { id: string; expected: RouteId; predicted: Predicted; score: number | null };
export type LiveScore = {
  n: number; correct: number; exact: number | null; ci: [number, number] | null;
  none: { precision: number | null; recall: number | null };
  failures: { fallback: number; tripwire: number; budget: number };
  confusion: Record<string, Record<string, number>>;
};

const ratio = (k: number, n: number) => (n ? +(k / n).toFixed(3) : null);

export function scoreLive(items: LiveItem[]): LiveScore {
  const s: LiveScore = { n: items.length, correct: 0, exact: null, ci: null, none: { precision: null, recall: null }, failures: { fallback: 0, tripwire: 0, budget: 0 }, confusion: {} };
  let predNone = 0, trueNone = 0, expNone = 0;
  for (const { expected, predicted } of items) {
    if (predicted === expected) s.correct++;
    if (predicted === "fallback" || predicted === "tripwire" || predicted === "budget") s.failures[predicted]++;
    if (predicted === "none") predNone++;
    if (expected === "none") expNone++;
    if (predicted === "none" && expected === "none") trueNone++;
    const row = (s.confusion[expected] ??= {});
    row[predicted] = (row[predicted] ?? 0) + 1;
  }
  s.exact = ratio(s.correct, s.n);
  s.ci = wilson(s.correct, s.n);
  s.none = { precision: ratio(trueNone, predNone), recall: ratio(trueNone, expNone) };
  return s;
}

export type LiveDeps = {
  env: Env;
  out: (s: string) => void;
  err: (s: string) => void;
  /** The bar on the Wilson 95% lower bound of exact match (router-bars.json "live.asks.exact_lo"). */
  bar: number;
  /** Tests pass a fake model; the real run builds the router's own model from env (routerAgentModel). */
  model?: MastraModelConfig;
  paceMs?: number;
  sleep?: (ms: number) => Promise<void>;
  outDir?: string;
  srcDir?: string;
  now?: () => Date;
};

const DEFAULT_OUT = new URL("../../fixtures/router/results/", import.meta.url).pathname;
const DEFAULT_SRC = new URL("../", import.meta.url).pathname;
const msgOf = (e: unknown) => (e instanceof Error ? e.message : "preflight failed");
/** Never the message or details of a run error: a MastraError from runEvals carries the item, so the ask text. Class and id only. */
const errId = (e: unknown) => {
  const name = e instanceof Error ? e.name : typeof e;
  const id = e && typeof e === "object" && "id" in e ? String((e as { id: unknown }).id).slice(0, 80) : "";
  return id ? `${name} ${id}` : name;
};

/**
 * The checks before anything is built, in order. Throws one clear line; nothing has been called. Returns the model ids that may answer.
 * Bedrock mode runs the full boot guard. Free mode runs the same checks as boot (opt-in only in development, every MODEL_* on the allowlist,
 * a key for every slot, no training writer outside development) except that the silent-training rule looks at the router chain only: it is the
 * one chain this command calls. Server boot is unchanged and still checks every chain. No boot chain log and no liveness ping either.
 */
export function liveGuards(env: Env): string[] {
  if (env.DEPLOY_ENV?.trim() === "production") throw new Error("eval:router --live refuses DEPLOY_ENV=production");
  if (isFreeMode(env)) {
    trainingProvidersAllowed(env); // throws when the training opt-in is set outside DEPLOY_ENV=development
    assertFreeOnly(env, ["router"]);
  } else assertBedrockOnly(env); // bedrock ids only
  assertFreeChainsIndependent(env); // #262: the router and the Verifier chains stay different families
  const ids = isFreeMode(env) ? freeChain("router", env) : [routerModel(env)];
  if (ids.length === 0) throw new Error("MODEL_PROVIDER_MODE=free but no key is set for the router chain (GROQ_API_KEY or OPENROUTER_API_KEY)");
  requireModelKeys(ids, env); // free mode: allowlisted free ids only, Bedrock refused; bedrock mode: bedrock ids and AWS credentials
  return ids;
}

/** One live run. Exit 0 when the bar holds, 1 when it fails or the run broke, 2 when a guard refused before any call. */
export async function runLive(deps: LiveDeps): Promise<number> {
  const { env, out, err } = deps;
  let ids: string[];
  let start: ReturnType<typeof startEvalRun>;
  try {
    ids = liveGuards(env);
    start = startEvalRun(ids, env); // refuses Bedrock in free mode; the provenance stamps the result
  } catch (e) {
    err(msgOf(e));
    return 2;
  }
  const paceMs = deps.paceMs ?? DEFAULT_PACE_MS;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const asks = frozenAsks();
  out(start.line);
  out(`router eval, live mode: ${asks.length} frozen asks, stage 3 model only, one call each, ${paceMs} ms apart`);

  const agent: Agent = createRouterAgent(deps.model ?? routerAgentModel(env));
  // logger: false so no Mastra log line can carry an ask; scores are kept in memory only.
  const mastra = new Mastra({ agents: { [ROUTER_AGENT_ID]: agent }, scorers: { [ROUTER_EXACT_ID]: routerExactScorer }, storage: new InMemoryStore(), logger: false });
  const byItem = new Map<object, FrozenAsk>();
  const data = asks.map((a) => {
    const requestContext = new RequestContext();
    requestContext.set(RUN_METER_KEY, newMeter(oneCall()));
    const item = { input: buildRouterPrompt(a.text), groundTruth: a.widgetId, requestContext };
    byItem.set(item, a);
    return item;
  });
  const items: LiveItem[] = [];
  let inconsistent = 0;
  let result: Awaited<ReturnType<typeof runEvals>>;
  try {
    result = await runEvals({
      target: mastra.getAgent(ROUTER_AGENT_ID),
      data,
      scorers: [routerExactScorer],
      targetOptions: { structuredOutput: LIVE_STRUCTURED_OUTPUT },
      concurrency: 1,
      onItemComplete: async ({ item, targetResult, scorerResults }) => {
        const ask = byItem.get(item as object);
        if (!ask) throw new Error("router live eval: an item came back that was not sent");
        const predicted = predictedOf(targetResult as Parameters<typeof predictedOf>[0]);
        const sr = (scorerResults as Record<string, { score?: number; notScorable?: unknown } | undefined>)[ROUTER_EXACT_ID];
        const score = typeof sr?.score === "number" && !sr.notScorable ? sr.score : null;
        if (score !== (predicted === ask.widgetId ? 1 : 0)) inconsistent++;
        items.push({ id: ask.id, expected: ask.widgetId, predicted, score });
        if (paceMs > 0 && items.length < asks.length) await sleep(paceMs);
      },
    });
  } catch (e) {
    err(`router live eval stopped after ${items.length} of ${asks.length} asks: ${errId(e)}. No result file was written.`);
    return 1;
  }

  const s = scoreLive(items);
  const f = (x: number | null) => (x === null ? "n/a" : x.toFixed(3));
  out(`asks        n=${s.n} exact=${f(s.exact)} wilson95=${s.ci ? `[${f(s.ci[0])}, ${f(s.ci[1])}]` : "[n/a]"} none_p=${f(s.none.precision)} none_r=${f(s.none.recall)} ` +
    `fallback=${s.failures.fallback} tripwire=${s.failures.tripwire} budget=${s.failures.budget}`);
  out(`  ${ROUTER_EXACT_ID} mean=${f(typeof result.scores[ROUTER_EXACT_ID] === "number" ? result.scores[ROUTER_EXACT_ID] : null)} items=${result.summary.totalItems}`);
  for (const [exp, row] of Object.entries(s.confusion)) {
    const wrong = Object.entries(row).filter(([got]) => got !== exp).map(([got, n]) => `${got}:${n}`);
    if (wrong.length) out(`  ${exp} -> ${wrong.join(" ")}`);
  }
  const lo = s.ci?.[0] ?? null;
  const complete = s.n === asks.length && result.summary.totalItems === asks.length && inconsistent === 0;
  const pass = complete && lo !== null && lo >= deps.bar;
  if (inconsistent) err(`router live eval: the scorer and the router's own result disagree on ${inconsistent} asks; the run does not count`);
  out(`bar (PROVISIONAL, evals/router-bars.json): live.asks.exact_lo ${f(lo)} >= ${deps.bar.toFixed(3)} ${pass ? "pass" : "FAIL"}`);

  const srcDir = deps.srcDir ?? DEFAULT_SRC;
  const fingerprint = promptFingerprint(srcDir).combined;
  const now = (deps.now ?? (() => new Date()))();
  const free = isFreeMode(env);
  const note = `router live eval on the ${asks.length} frozen asks, stage 3 model only: ${s.correct}/${s.n} exact, Wilson 95% ${s.ci ? `${s.ci[0]} to ${s.ci[1]}` : "n/a"}, ` +
    `bar live.asks.exact_lo ${deps.bar} (PROVISIONAL) ${pass ? "met" : "not met"}; models ${ids.join(", ")}${free ? `; ${FREE_EVAL_LABEL}` : ""}`;
  // The fingerprint is recorded only for a passing run, so prompt-lock:update refuses a failing one. ranOnFingerprint keeps what actually ran.
  const report = withProvenance({
    eval: "router-live", date: now.toISOString().slice(0, 10), fingerprint: pass ? fingerprint : null, ranOnFingerprint: fingerprint, note, pass,
    bar: { "live.asks.exact_lo": deps.bar, got: lo }, asks: s, scores: result.scores, summary: result.summary, items,
  }, start.provenance);
  const dir = deps.outDir ?? DEFAULT_OUT;
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `eval-router-live-${now.getTime().toString(36)}.json`);
  writeFileSync(file, JSON.stringify(report, null, 1) + "\n");
  out(`report: ${file}`);
  out(pass ? "passed: record it with npm run prompt-lock:update -- --result <report>" : "failed: the report has no fingerprint, so prompt-lock:update will refuse it");
  return pass ? 0 : 1;
}
