// Live mode of eval:answer (founder chat step 5, decision 2026-11-25): the real answer agent drafts, the real Verifier judges, and a judge
// of a third model family scores support. The ledger is the synthetic fixture, embedded with the local bag-of-words embedder (fixture
// retrieval, no model). Each ask runs the product's own phases: prepareAnswer (scan, search, abstain), then the draft call through
// runEvals with the agent resolved by mastra.getAgent("chat-answer"), then finishAnswerTraced (screen, Verifier, honest gaps).
// Deterministic gates score every drafted ask first; the judge runs only on asks whose gates passed. No text is printed or written.
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runEvals, type RunEvalsResult } from "@mastra/core/evals";
import type { MastraModelConfig } from "@mastra/core/llm";
import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { ANSWER_AGENT_ID, createAnswerAgent } from "../src/answer/agent";
import { checkBars, scoreCase, summarise, type AnswerFixture, type AnswerMetrics, type BarCheck, type CaseScore } from "../src/answer/eval";
import { ANSWER_STRUCTURED_OUTPUT, finishAnswerTraced, prepareAnswer, stopAnswer, type AnswerPrep, type AnswerResult } from "../src/answer/run";
import { resolveModel } from "../src/bedrock-model";
import { logFailure } from "../src/brief/log";
import { emptyBrief } from "../src/brief/schema";
import { startEvalRun, withProvenance } from "../src/evals/free-label";
import { promptFingerprint } from "../src/gate/fingerprint";
import { requireModelKeys } from "../src/insights/preflight";
import { embedPending } from "../src/ledger/embed";
import { createJudgeAgent, makeJudge, type Judge } from "../src/ledger/judge";
import { memoryLedgerStore } from "../src/ledger/store";
import { createBudget, DEFAULT_BUDGET } from "../src/listener/budget";
import { memoryListenerStore } from "../src/listener/store";
import { assertBedrockOnly, assertEvalJudgeIndependent, assertFreeChainsIndependent, assertJudgeIndependent, assertVerifierIndependent, evalJudgeModel, insightModel, verifierModel } from "../src/models";
import { createAnswerLiveScorers, extractDraft, JUDGE_BAR, LIVE_IDS, type LiveHooks, type LiveItem } from "../src/mastra/scorers/answer-live";
import { bagOfWordsEmbedder, seedLedger } from "../tests/helpers/insight-fakes";

const PROJECT = "eval-answer-live";
const RUN = "arun_evalanswerlive00000";

/** The three models of a live run. The script builds them from the environment; tests pass fakes. */
export type LiveModels = { agentModel: MastraModelConfig; verifier: Judge; judgeModel: MastraModelConfig };
export type LiveRun = {
  evals?: RunEvalsResult; scores: CaseScore[]; metrics: AnswerMetrics; bars: BarCheck[];
  drafted: number; stops: Record<string, number>; tokens: { inputTokens: number; outputTokens: number }; failed?: true;
};

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Runs every ask of the fixture live. Errors inside runEvals are caught and reported as `failed` (the message could carry the prompt). */
export async function runLive(fixture: AnswerFixture, minSim: string, models: LiveModels, clock: () => Date = () => new Date()): Promise<LiveRun> {
  const ledger = memoryLedgerStore();
  const rows = await seedLedger(ledger, PROJECT, fixture.ledger.map((r) => ({ text: r.text, publishedAt: r.publishedAt })));
  const idByKey = new Map(fixture.ledger.map((r, i) => [r.key, rows[i].id]));
  const quoteById = new Map(rows.map((r) => [r.id, r.quote]));
  const known = new Set(rows.map((r) => r.id));
  const embedder = bagOfWordsEmbedder();
  await embedPending(ledger, embedder, { projectId: PROJECT });
  const read = { ledger, listener: memoryListenerStore(), briefs: { latest: async (p: string) => emptyBrief({ projectId: p, createdBy: "site" }) }, embedder, budget: createBudget({ ...DEFAULT_BUDGET }) };
  const finishDeps = { judge: models.verifier, ledger, clock };

  // Phase 1 per ask, no model: an abstain or a guard stop is final here; the rest become eval items.
  const final = new Map<string, AnswerResult>();
  const preps = new Map<string, AnswerPrep>();
  for (const c of fixture.asks) {
    const p = await prepareAnswer({ read, env: { ANSWER_MIN_SIM: minSim } }, { projectId: PROJECT, runId: RUN, ask: c.ask, budget: createBudget({ ...DEFAULT_BUDGET }) });
    if (p.kind === "done") final.set(c.id, p.result);
    else preps.set(c.id, p.prep);
  }

  const settled = new Map<string, Promise<LiveItem>>();
  const gates = new Map<string, Map<string, boolean>>();
  const hooks: LiveHooks = {
    settle(askId, output) {
      let p = settled.get(askId);
      if (!p) {
        const prep = preps.get(askId);
        if (!prep) throw new Error("unknown ask");
        const { draft, usable } = extractDraft(output);
        p = finishAnswerTraced(finishDeps, prep, usable ? { object: draft } : { usedFallbackValue: true }).then((trace) => ({ usable, trace, known, shown: prep.shown }));
        settled.set(askId, p);
      }
      return p;
    },
    quotes: async (_askId, ids) => new Map(ids.map((id) => [id, quoteById.get(id) ?? ""])),
    gate(askId, gateId, ok) {
      const m = gates.get(askId) ?? new Map<string, boolean>();
      m.set(gateId, ok);
      gates.set(askId, m);
    },
    gatesOk: (askId) => [LIVE_IDS.cites, LIVE_IDS.gaps].every((g) => gates.get(askId)?.get(g) === true),
  };
  const { gates: gateScorers, scorers } = createAnswerLiveScorers(hooks, models.judgeModel);

  const tokens = { inputTokens: 0, outputTokens: 0 };
  let evals: RunEvalsResult | undefined;
  let failed: true | undefined;
  if (preps.size > 0) {
    const mastra = new Mastra({
      agents: { [ANSWER_AGENT_ID]: createAnswerAgent(models.agentModel) },
      scorers: { ...Object.fromEntries(gateScorers.map((g) => [g.id, g])), draftCitations: scorers.draftCitations, coverage: scorers.coverage, judge: scorers.judge },
      storage: new InMemoryStore() as never,
      logger: false,
    });
    try {
      evals = await runEvals({
        target: mastra.getAgent(ANSWER_AGENT_ID),
        data: [...preps].map(([askId, prep]) => ({ input: prep.prompt, groundTruth: { askId }, requestContext: prep.requestContext })),
        gates: gateScorers,
        scorers: [scorers.draftCitations, scorers.coverage, { scorer: scorers.judge, threshold: JUDGE_BAR }],
        targetOptions: { structuredOutput: ANSWER_STRUCTURED_OUTPUT as never },
        concurrency: 1,
        onItemComplete: async ({ item, targetResult }) => {
          const askId = (item.groundTruth as { askId: string }).askId;
          const r = targetResult as { tripwire?: { metadata?: { rule?: string } } | false; usedFallbackValue?: boolean; object?: unknown; usage?: { inputTokens?: unknown; outputTokens?: unknown } };
          tokens.inputTokens += num(r.usage?.inputTokens);
          tokens.outputTokens += num(r.usage?.outputTokens);
          if (r.tripwire) final.set(askId, { answer: stopAnswer(), stop: r.tripwire.metadata?.rule === "budget" ? "budget" : "guard_blocked" });
          else if (r.usedFallbackValue) final.set(askId, { answer: stopAnswer(), stop: "answer_fallback" });
          else {
            const prep = preps.get(askId)!;
            // The gates ran first and settled this ask; settle it here only if they did not.
            const t = (await settled.get(askId))?.trace ?? (await finishAnswerTraced(finishDeps, prep, { object: r.object }));
            final.set(askId, t.stop ? { answer: t.answer, stop: t.stop } : { answer: t.answer });
          }
        },
      });
    } catch (e) {
      logFailure("eval-answer.live", e); // the error class and code only, never the message (it can carry the prompt)
      failed = true;
    }
  }

  const scores = fixture.asks.map((c) => scoreCase(c, final.get(c.id) ?? { answer: stopAnswer(), stop: "answer_error" }, (k) => idByKey.get(k)));
  const metrics = summarise(scores);
  const stops: Record<string, number> = {};
  for (const r of final.values()) if (r.stop) stops[r.stop] = (stops[r.stop] ?? 0) + 1;
  return { ...(evals ? { evals } : {}), scores, metrics, bars: checkBars(metrics), drafted: preps.size, stops, tokens, ...(failed ? { failed } : {}) };
}

/** A pass needs at least one drafted ask, every gate and threshold of runEvals, and every provisional bar. Only a pass carries the fingerprint. */
export function livePassed(r: LiveRun): boolean {
  if (r.failed || r.drafted === 0 || r.evals?.verdict !== "passed") return false;
  return (r.evals.gateResults ?? []).every((g) => g.passed) && r.bars.every((b) => b.ok);
}

type Env = Record<string, string | undefined>;
/** What `--live` may have injected: tests pass fake models, a fixed fingerprint and an in-memory writer. Unset, the real ones are built. */
export type LiveDeps = { models?: (env: Env) => LiveModels; fingerprint?: () => string; write?: (name: string, json: string) => string; now?: () => Date };
export type LiveIo = { out: (s: string) => void; err: (s: string) => void; live?: LiveDeps };

const OUT_DIR = fileURLToPath(new URL("../fixtures/answer/results/", import.meta.url));
const defaultWrite = (name: string, json: string): string => {
  mkdirSync(OUT_DIR, { recursive: true });
  const path = `${OUT_DIR}${name}`;
  writeFileSync(path, json);
  return path;
};
/** The same fingerprint prompt-lock computes: a result carries it only when it was a pass on these exact prompts. */
const defaultFingerprint = () => promptFingerprint(fileURLToPath(new URL("../src/", import.meta.url))).combined;
/** The real models: the insight model writes (as the product's answer agent), the Verifier judges claims, the eval judge scores support. */
const defaultModels = (env: Env): LiveModels => ({
  agentModel: resolveModel(insightModel(env), env),
  verifier: makeJudge(createJudgeAgent(resolveModel(verifierModel(env), env)), verifierModel(env)),
  judgeModel: resolveModel(evalJudgeModel(env), env),
});

const pct = (v: unknown) => (typeof v === "number" ? v.toFixed(3) : "n/a");
const numbersOnly = (o: Record<string, unknown> | undefined): Record<string, number> =>
  Object.fromEntries(Object.entries(o ?? {}).filter((e): e is [string, number] => typeof e[1] === "number"));

/** `npm run eval:answer -- --live`. Exit 0 on a pass, 1 on a run that is not a pass, 2 when a check refuses it before any model call. */
export async function liveMain(fixture: AnswerFixture, minSim: string, env: Env, io: LiveIo): Promise<number> {
  if (env.DEPLOY_ENV?.trim().toLowerCase() === "production") { io.err("eval-answer: --live must not run against production"); return 2; }
  let started: ReturnType<typeof startEvalRun>;
  try {
    // The guards of every live eval: Bedrock ids only (free ids only in free mode), separate model families, keys or credentials present.
    assertBedrockOnly(env);
    assertJudgeIndependent(env);
    assertVerifierIndependent(env);
    assertEvalJudgeIndependent(env);
    assertFreeChainsIndependent(env);
    const ids = [insightModel(env), verifierModel(env), evalJudgeModel(env)];
    requireModelKeys(ids, env);
    started = startEvalRun(ids, env);
  } catch (e) {
    io.err(`eval-answer: --live refused: ${e instanceof Error ? e.message : "a model check failed"}`);
    return 2;
  }
  const fingerprint = io.live?.fingerprint ?? defaultFingerprint;
  const now = io.live?.now ?? (() => new Date());
  const fpStart = fingerprint();
  io.out(`eval-answer: live mode (answer agent, Verifier and support judge on real models; fixture ledger, bag-of-words retrieval, floor ${minSim})`);
  io.out(`  ${started.line}`);

  const r = await runLive(fixture, minSim, (io.live?.models ?? defaultModels)(env), now);
  const x = r.metrics;
  const sameFp = fingerprint() === fpStart;
  const passed = livePassed(r) && sameFp;
  const met = r.bars.filter((b) => b.ok).length;
  io.out(`  asks ${x.asks}  answerable ${x.answerable}  drafted ${r.drafted}  abstained ${x.abstained}  stops ${x.stops}  kept claims ${x.kept}  tokens ${r.tokens.inputTokens}/${r.tokens.outputTokens}`);
  if (r.failed) io.out("  the eval runner failed (see the warn line): no gate or judge result");
  for (const g of r.evals?.gateResults ?? []) io.out(`  gate  ${g.id.padEnd(22)} ${pct(g.score)}  ${g.passed ? "ok" : "failed"}`);
  for (const t of r.evals?.thresholdResults ?? []) io.out(`  judge ${t.id.padEnd(22)} ${pct(t.averageScore)}  bar >= ${JUDGE_BAR} (provisional)  ${t.passed ? "ok" : "bar_miss"}`);
  const evalScores = numbersOnly(r.evals?.scores);
  for (const id of [LIVE_IDS.draftCitations, LIVE_IDS.coverage]) io.out(`  score ${id.padEnd(22)} ${pct(evalScores[id])}`);
  const skipped = r.evals?.summary.notScorable ?? {};
  if (Object.keys(skipped).length) io.out(`  not scorable: ${Object.entries(skipped).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  // Accuracy and coverage side by side: a high accuracy on few kept claims is not a good answer.
  for (const b of r.bars) io.out(`  ${b.name.padEnd(16)} ${pct(b.value)}  bar >= ${b.bar} (provisional)  ${b.ok ? "ok" : "bar_miss"}`);
  io.out(`eval-answer: verdict ${r.evals?.verdict ?? "none"}; provisional bars met ${met} of ${r.bars.length}; ${passed ? "PASS" : "not a pass"}`);

  const why = passed ? "" : r.failed ? " The runner failed." : !sameFp ? " The prompts changed during the run." : " Not a pass, so no fingerprint.";
  const note = `eval:answer --live on ${x.asks} fixture asks: ${r.drafted} drafted, ${x.kept} kept claims, verdict ${r.evals?.verdict ?? "none"}, bars met ${met} of ${r.bars.length}.${why}`;
  const report = withProvenance({
    eval: "answer", date: now().toISOString().slice(0, 10), note, ...(passed ? { fingerprint: fpStart } : {}), passed,
    verdict: r.evals?.verdict ?? null, gateResults: r.evals?.gateResults ?? [], thresholdResults: r.evals?.thresholdResults ?? [], judgeBar: JUDGE_BAR,
    scores: evalScores, notScorable: skipped, metrics: x, bars: r.bars, cases: r.scores, drafted: r.drafted, stops: r.stops, tokens: r.tokens,
  }, started.provenance);
  const path = (io.live?.write ?? defaultWrite)(`eval-answer-live-${now().toISOString().replace(/[:.]/g, "-")}.json`, JSON.stringify(report, null, 1));
  io.out(`eval-answer: result written to ${path}`);
  io.out(passed ? `  record it with: npm run prompt-lock:update -- --result ${path}` : "  no fingerprint in this result: prompt-lock:update refuses it");
  return passed ? 0 : 1;
}
