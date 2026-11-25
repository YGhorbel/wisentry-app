import { z } from "zod";
import askFixtures from "../../fixtures/router/asks.json";
import paraphraseFixtures from "../../fixtures/router/paraphrases.json";
import { withSpace, type Embedder } from "../ledger/embed";
import type { EmbedSpace } from "../ledger/space";
import { wilson } from "../listener/stats";
import { WIDGETS_DATA } from "../registry/widgets-data";
import { buildIndex, committedExamples, type ExampleIndex } from "./examples";
import { pad, ROUTE_IDS, type RouteId } from "./keywords";
import { route, type RouteResult } from "./router";

/**
 * Founder chat step 6: the router eval in fixture mode. 50 frozen asks and 2 paraphrases each, scored apart. Stage 2 uses a
 * deterministic bag-of-words embedder (a stand-in, not the real embedder) and stage 3 is absent, so this measures the keyword map and
 * the examples only, costs nothing and makes no call. Every number it prints is PROVISIONAL until a run on the real embedder and model.
 */
const RouteIdSchema = z.enum(ROUTE_IDS);
export const FrozenAskSchema = z.strictObject({ id: z.string().regex(/^a\d{2}$/), widgetId: RouteIdSchema, text: z.string().trim().min(1).max(500) });
export const ParaphraseSchema = z.strictObject({ of: z.string().regex(/^a\d{2}$/), widgetId: RouteIdSchema, text: z.string().trim().min(1).max(500) });
export type FrozenAsk = z.infer<typeof FrozenAskSchema>;
export type Paraphrase = z.infer<typeof ParaphraseSchema>;

export const frozenAsks = (): FrozenAsk[] => z.array(FrozenAskSchema).length(50).parse(askFixtures);
export const paraphrases = (): Paraphrase[] => z.array(ParaphraseSchema).length(100).parse(paraphraseFixtures);

export const BAG_SPACE: EmbedSpace = { model: "fixture/bag-of-words", version: "1", dims: 768 };

const STOP = new Set(("a an the and or of to in on for with at by from is are was were be been do does did has have had it its this that " +
  "these those my our we i you your me us what which who how any anything there their them they some show tell me please about").split(" "));

const stem = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
}

/** Counts of hashed content words. Same text, same vector; no model, no network. */
export function bagEmbedder(): Embedder {
  return withSpace(async (texts: string[]) => texts.map((t) => {
    const v = new Array<number>(BAG_SPACE.dims).fill(0);
    for (const w of pad(t).trim().split(" ")) if (w && !STOP.has(w)) v[fnv(stem(w)) % BAG_SPACE.dims] += 1;
    return v;
  }), BAG_SPACE);
}

export type Predicted = RouteId | "unrouted" | "fallback" | "error";
export type Row = { expected: RouteId; got: RouteResult };
export type Score = {
  n: number;
  correct: number;
  exact: number;
  ci: [number, number] | null;
  stages: { "1": number; "2": number; "3": number; unrouted: number };
  none: { precision: number | null; recall: number | null };
  confusion: Record<string, Record<string, number>>;
  byGroup: Record<string, { n: number; correct: number }>;
};

/** What the router decided: a widget, a deliberate "none", or no decision (unrouted, fallback, error), which is never correct. */
const predicted = (r: RouteResult): Predicted => (r.outcome === "hit" || r.outcome === "none" ? r.widgetId : r.outcome);
const GROUP = new Map<string, string>(WIDGETS_DATA.map((w) => [w.id, w.group]));
const ratio = (k: number, n: number) => (n ? +(k / n).toFixed(3) : null);

export function score(rows: Row[]): Score {
  const s: Score = { n: rows.length, correct: 0, exact: 0, ci: null, stages: { "1": 0, "2": 0, "3": 0, unrouted: 0 }, none: { precision: null, recall: null }, confusion: {}, byGroup: {} };
  let predNone = 0, trueNone = 0, expNone = 0;
  for (const { expected, got } of rows) {
    const p = predicted(got);
    const ok = p === expected;
    if (ok) s.correct++;
    if (got.outcome === "unrouted") s.stages.unrouted++; else s.stages[String(got.stage) as "1" | "2" | "3"]++;
    if (p === "none") predNone++;
    if (expected === "none") expNone++;
    if (ok && expected === "none") trueNone++;
    const row = (s.confusion[expected] ??= {});
    row[p] = (row[p] ?? 0) + 1;
    const g = (s.byGroup[GROUP.get(expected) ?? "none"] ??= { n: 0, correct: 0 });
    g.n++;
    if (ok) g.correct++;
  }
  s.exact = s.n ? s.correct / s.n : 0;
  s.ci = wilson(s.correct, s.n);
  s.none = { precision: ratio(trueNone, predNone), recall: ratio(trueNone, expNone) };
  return s;
}

export type FixtureEval = { asks: Score; paraphrases: Score; dollarsPerAsk: number; embedder: string };

/** Runs both sets through the real `route` with the bag embedder and no stage 3. Nothing is recorded and nothing is logged. */
export async function runFixtureEval(): Promise<FixtureEval> {
  const embed = bagEmbedder();
  let idx: Promise<ExampleIndex> | null = null;
  const deps = { embed, index: () => (idx ??= buildIndex(committedExamples(), embed)), log: () => {} };
  const run = async (items: { widgetId: RouteId; text: string }[]): Promise<Row[]> => {
    const rows: Row[] = [];
    for (const it of items) rows.push({ expected: it.widgetId, got: await route("eval", it.text, deps) });
    return rows;
  };
  return { asks: score(await run(frozenAsks())), paraphrases: score(await run(paraphrases())), dollarsPerAsk: 0, embedder: BAG_SPACE.model };
}
