import { z } from "zod";
import { wilson } from "../listener/stats";
import type { AnswerResult } from "./run";

/**
 * The offline eval for founder chat step 5 (`npm run eval:answer`). Pure scoring over a fixture of synthetic asks on a synthetic ledger.
 * accuracy: share of kept claims whose evidence ids all sit in the ask's relevant rows. coverage: mean coverage.ratio over answerable asks
 * (an answerable ask that abstained counts 0). abstain precision and recall treat "abstained" as the positive and "not answerable" as the truth.
 */
const Key = z.string().regex(/^[a-z0-9-]{1,40}$/);
export const AnswerFixtureSchema = z.strictObject({
  note: z.string().max(400).optional(),
  ledger: z.array(z.strictObject({ key: Key, text: z.string().min(1).max(280), publishedAt: z.string().datetime().optional() })).min(1).max(200),
  asks: z.array(z.strictObject({ id: Key, ask: z.string().min(1).max(500), answerable: z.boolean(), relevant: z.array(Key).max(50) })).min(1).max(200),
}).superRefine((f, ctx) => {
  const keys = new Set(f.ledger.map((r) => r.key));
  if (keys.size !== f.ledger.length) ctx.addIssue({ code: "custom", message: "duplicate ledger key" });
  if (new Set(f.asks.map((a) => a.id)).size !== f.asks.length) ctx.addIssue({ code: "custom", message: "duplicate ask id" });
  f.asks.forEach((a, i) => {
    if (a.relevant.some((k) => !keys.has(k))) ctx.addIssue({ code: "custom", path: ["asks", i, "relevant"], message: "unknown ledger key" });
    if (a.answerable && a.relevant.length === 0) ctx.addIssue({ code: "custom", path: ["asks", i, "relevant"], message: "an answerable ask needs relevant rows" });
  });
});
export type AnswerFixture = z.infer<typeof AnswerFixtureSchema>;
export type AskCase = AnswerFixture["asks"][number];

export type CaseScore = { id: string; answerable: boolean; abstained: boolean; stop?: string; kept: number; grounded: number; ratio: number };
export type Interval = [number, number] | null;
export type AnswerMetrics = {
  asks: number; answerable: number; abstained: number; stops: number;
  kept: number; accuracy: number | null; accuracyCI: Interval;
  coverage: number | null;
  abstainPrecision: number | null; abstainPrecisionCI: Interval;
  abstainRecall: number | null; abstainRecallCI: Interval;
};

/** PROVISIONAL bars, set before any live run and not measured: a starting point for the first founder-approved live eval, not a claim. */
export const PROVISIONAL_BARS = {
  accuracy: { op: ">=", value: 0.9 },
  coverage: { op: ">=", value: 0.5 },
  abstainPrecision: { op: ">=", value: 0.8 },
  abstainRecall: { op: ">=", value: 0.8 },
} as const;
export type BarName = keyof typeof PROVISIONAL_BARS;

/** Pure. One ask's score. `idOf` maps a ledger key to the evidence id it was seeded as. */
export function scoreCase(c: AskCase, r: AnswerResult, idOf: (key: string) => string | undefined): CaseScore {
  const relevant = new Set(c.relevant.map(idOf).filter((x): x is string => !!x));
  const grounded = r.answer.claims.filter((cl) => cl.evidenceIds.length > 0 && cl.evidenceIds.every((id) => relevant.has(id))).length;
  return {
    id: c.id, answerable: c.answerable, abstained: r.answer.abstained !== undefined, ...(r.stop ? { stop: r.stop } : {}),
    kept: r.answer.claims.length, grounded, ratio: r.answer.coverage.ratio,
  };
}

const rate = (k: number, n: number): number | null => (n ? +(k / n).toFixed(4) : null);

/** Pure. The four metrics, each proportion with its Wilson 95% interval. A metric with nothing to count is null, never 0. */
export function summarise(scores: CaseScore[]): AnswerMetrics {
  const kept = scores.reduce((n, s) => n + s.kept, 0);
  const grounded = scores.reduce((n, s) => n + s.grounded, 0);
  const answerable = scores.filter((s) => s.answerable);
  const tp = scores.filter((s) => s.abstained && !s.answerable).length;
  const fp = scores.filter((s) => s.abstained && s.answerable).length;
  const fn = scores.filter((s) => !s.abstained && !s.answerable).length;
  return {
    asks: scores.length, answerable: answerable.length, abstained: tp + fp, stops: scores.filter((s) => s.stop).length,
    kept, accuracy: rate(grounded, kept), accuracyCI: wilson(grounded, kept),
    coverage: answerable.length ? +(answerable.reduce((n, s) => n + s.ratio, 0) / answerable.length).toFixed(4) : null,
    abstainPrecision: rate(tp, tp + fp), abstainPrecisionCI: wilson(tp, tp + fp),
    abstainRecall: rate(tp, tp + fn), abstainRecallCI: wilson(tp, tp + fn),
  };
}

export type BarCheck = { name: BarName; value: number | null; bar: number; ok: boolean };
/** Pure. Each provisional bar against its metric. A null metric is not ok: nothing was measured. */
export function checkBars(m: AnswerMetrics): BarCheck[] {
  return (Object.keys(PROVISIONAL_BARS) as BarName[]).map((name) => {
    const value = m[name];
    const bar = PROVISIONAL_BARS[name].value;
    return { name, value, bar, ok: value !== null && value >= bar };
  });
}

/** Runs every ask, in order, through `answer` and scores it. The runner is injected: fixture mode passes fakes, a live mode would pass real deps. */
export async function runAnswerEval(fixture: AnswerFixture, answer: (c: AskCase) => Promise<AnswerResult>, idOf: (key: string) => string | undefined): Promise<{ scores: CaseScore[]; metrics: AnswerMetrics; bars: BarCheck[] }> {
  const scores: CaseScore[] = [];
  for (const c of fixture.asks) scores.push(scoreCase(c, await answer(c), idOf));
  const metrics = summarise(scores);
  return { scores, metrics, bars: checkBars(metrics) };
}
