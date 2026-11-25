// Founder chat step 5 eval: accuracy, coverage and abstain precision and recall of `answerAsk` on synthetic asks (fixtures/answer/asks.json).
// Fixture mode (the default): a fake agent (it cites the top three quotes it is shown), a fake judge (always "supported"), a bag-of-words
// embedder and an in-memory ledger. No model, no network, no database. It measures the pipeline's plumbing, NOT answer quality.
// Live mode (`--live`, scripts/eval-answer-live.ts): the real answer agent, Verifier and a support judge of another family, on the same
// fixture ledger; it writes fixtures/answer/results/eval-answer-live-<stamp>.json, which carries the prompt fingerprint only on a pass.
// Prints counts and rates only, never ask or quote text. Usage: npm run eval:answer [-- --live]
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createAnswerAgent } from "../src/answer/agent";
import { AnswerFixtureSchema, PROVISIONAL_BARS, runAnswerEval, type AnswerFixture, type Interval } from "../src/answer/eval";
import { answerAsk } from "../src/answer/run";
import { liveMain, type LiveDeps } from "./eval-answer-live";
import { emptyBrief } from "../src/brief/schema";
import { embedPending } from "../src/ledger/embed";
import { memoryLedgerStore } from "../src/ledger/store";
import { createBudget, DEFAULT_BUDGET } from "../src/listener/budget";
import { memoryListenerStore } from "../src/listener/store";
import { bagOfWordsEmbedder, idsIn, scriptedJudge, scriptedModel, seedLedger } from "../tests/helpers/insight-fakes";

/** The floor for the bag-of-words space only, picked on this fixture (0.15 separated answerable from not best; 0.2 and 0.3 abstained on answerable asks). It says nothing about a real embed space. */
export const FIXTURE_MIN_SIM = "0.15";
const PROJECT = "eval-answer-fixture";
const RUN = "arun_evalanswerfixture00";
const NOW = new Date("2026-11-04T12:00:00Z");

export type EvalAnswerDeps = { fixture: () => unknown; out: (s: string) => void; err: (s: string) => void; live?: LiveDeps };

const pct = (v: number | null) => (v === null ? "n/a" : v.toFixed(3));
const ci = (i: Interval) => (i ? `[${i[0].toFixed(3)}, ${i[1].toFixed(3)}]` : "[n/a]");

/** Fixture mode: seed the synthetic ledger, embed it, and answer every ask with fakes. Returns the eval result. */
export async function runFixture(fixture: AnswerFixture, minSim: string) {
  const ledger = memoryLedgerStore();
  const rows = await seedLedger(ledger, PROJECT, fixture.ledger.map((r) => ({ text: r.text, publishedAt: r.publishedAt })));
  const idByKey = new Map(fixture.ledger.map((r, i) => [r.key, rows[i].id]));
  const embedder = bagOfWordsEmbedder();
  await embedPending(ledger, embedder, { projectId: PROJECT });
  const m = scriptedModel((pr) => JSON.stringify({
    claims: [{ text: "Flatmates report this problem", claimType: "demand", evidenceIds: idsIn(pr).slice(0, 3), strength: "strong", kind: "observed" }],
    gaps: [],
  }));
  const agent = createAnswerAgent(m.model);
  const judge = scriptedJudge();
  const read = { ledger, listener: memoryListenerStore(), briefs: { latest: async (p: string) => emptyBrief({ projectId: p, createdBy: "site" }) }, embedder, budget: createBudget({ ...DEFAULT_BUDGET }) };
  const result = await runAnswerEval(fixture, (c) => answerAsk(
    { read, agent, judge, ledger, clock: () => NOW, env: { ANSWER_MIN_SIM: minSim } },
    { projectId: PROJECT, runId: RUN, ask: c.ask, budget: createBudget({ ...DEFAULT_BUDGET }) },
  ), (k) => idByKey.get(k));
  return { ...result, modelCalls: m.state.calls, judgeCalls: judge.calls };
}

export async function main(argv: string[], env: Record<string, string | undefined>, deps: EvalAnswerDeps): Promise<number> {
  const unknown = argv.filter((a) => a !== "--fixture" && a !== "--live");
  if (unknown.length) { deps.err(`eval-answer: unknown argument (${unknown.length}); only --fixture or --live is accepted`); return 2; }
  const live = argv.includes("--live");
  if (live && argv.includes("--fixture")) { deps.err("eval-answer: pass --fixture or --live, not both"); return 2; }
  const parsed = AnswerFixtureSchema.safeParse(deps.fixture());
  if (!parsed.success) { deps.err(`eval-answer: fixture is invalid (${parsed.error.issues.length} issues)`); return 1; }
  const minSim = env.ANSWER_MIN_SIM?.trim() || FIXTURE_MIN_SIM;
  if (live) return liveMain(parsed.data, minSim, env, deps);

  const r = await runFixture(parsed.data, minSim);
  const x = r.metrics;
  deps.out(`eval-answer: fixture mode (fake agent, fake judge, bag-of-words embedder, floor ${minSim}): plumbing only, not a quality result`);
  deps.out(`  asks ${x.asks}  answerable ${x.answerable}  abstained ${x.abstained}  stops ${x.stops}  kept claims ${x.kept}  model calls ${r.modelCalls}  judge calls ${r.judgeCalls}`);
  const ciOf = { accuracy: x.accuracyCI, coverage: null, abstainPrecision: x.abstainPrecisionCI, abstainRecall: x.abstainRecallCI } as const;
  for (const b of r.bars) {
    deps.out(`  ${b.name.padEnd(16)} ${pct(b.value)}  ${b.name === "coverage" ? "(mean ratio)" : ci(ciOf[b.name])}  bar ${PROVISIONAL_BARS[b.name].op} ${b.bar} (provisional)  ${b.ok ? "ok" : "bar_miss"}`);
  }
  deps.out(`eval-answer: provisional bars met ${r.bars.filter((b) => b.ok).length} of ${r.bars.length}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = fileURLToPath(new URL("../fixtures/answer/asks.json", import.meta.url));
  process.exitCode = await main(process.argv.slice(2), process.env, {
    fixture: () => JSON.parse(readFileSync(path, "utf8")),
    out: (s) => console.log(s),
    err: (s) => console.error(s),
  });
}
