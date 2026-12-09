// H10: eval history and trend in app.eval_results (migration 0037, ADR #158 D4). One row per metric per eval run: numbers, bars,
// model ids, the prompt-lock fingerprint and a git sha only. No prompt text, no output text, no emails, no keys: the schema refuses
// anything that is not a short label. Fed by scripts/import-evals.ts; the CI gate stays file-based and never writes here.
import { z } from "zod";
import { BACKFILL_CLASS, PACK_REF_RE, packRef } from "../registry/classes";
import { FREE_EVAL_LABEL, isFreeEvalModel, MODEL_ID_RE } from "./free-label";

/** A results file stem, for example `step-q-report`. Lowercase, digits and dashes only. */
export const EVAL_ID_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
/** `area.name` as in bars.json, for example `report.sentenceUnsupportedRate`. Letters and digits only, so no sentence fits. */
export const METRIC_RE = /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/;
export { MODEL_ID_RE } from "./free-label";
/** `fingerprint.combined` from evals/prompt-lock.json. */
export const FINGERPRINT_RE = /^[0-9a-f]{64}$/;
export const GIT_SHA_RE = /^[0-9a-f]{7,40}$/;
export const RUN_ENVS = ["ci_fixture", "live"] as const;
export type RunEnv = (typeof RUN_ENVS)[number];
/** The pack of every result recorded before C6 of ADR #179 (migration 0043 backfills old rows to it): b2c v1, today's behaviour. */
export const EVAL_BACKFILL_PACK_REF = packRef(BACKFILL_CLASS);

const finite = z.number().refine(Number.isFinite, "must be finite");

export const EvalResultInputSchema = z
  .strictObject({
    evalId: z.string().regex(EVAL_ID_RE),
    metric: z.string().max(80).regex(METRIC_RE),
    value: finite,
    barMin: finite.nullable(),
    barMax: finite.nullable(),
    promptFingerprint: z.string().regex(FINGERPRINT_RE).nullable(),
    modelIds: z.array(z.string().regex(MODEL_ID_RE)).max(8),
    gitSha: z.string().regex(GIT_SHA_RE).nullable(),
    runEnv: z.enum(RUN_ENVS),
    /** The class pack the eval ran under, for example `b2b@1` (C6 of ADR #179). */
    packRef: z.string().regex(PACK_REF_RE),
    at: z.date().refine((d) => !Number.isNaN(d.getTime()), "invalid date"),
  })
  .refine((r) => r.barMin === null || r.barMax === null || r.barMin <= r.barMax, "bar_min above bar_max");
export type EvalResultInput = z.infer<typeof EvalResultInputSchema>;
/** #205: a row whose models include a free one carries FREE_EVAL_LABEL; a Bedrock-only row carries none. */
export type FreeLabel = { freeModel: boolean; label: typeof FREE_EVAL_LABEL | null };
/** A stored row: the input plus `passed`, which the history computes from the bars, and the free-model label from the model ids. */
export type EvalResultRow = EvalResultInput & { passed: boolean } & FreeLabel;
export type EvalResult = EvalResultRow & { id: number };

export type ListOptions = { evalId?: string; metric?: string; runEnv?: RunEnv; limit?: number };
export const LIST_LIMIT = { default: 1000, max: 5000 } as const;

export interface EvalResultStore {
  /** Inserts, or replaces the row with the same (eval_id, metric, pack_ref, at). `created` is false when it replaced one. */
  upsert(r: EvalResultRow): Promise<{ created: boolean }>;
  /** Rows oldest first (ties by id), optionally filtered. */
  list(opts?: ListOptions): Promise<EvalResult[]>;
}

const EPS = 1e-9;

/** The free flag and label for a set of model ids (#205). */
export function labelFor(modelIds: readonly string[]): FreeLabel {
  const freeModel = modelIds.some(isFreeEvalModel);
  return { freeModel, label: freeModel ? FREE_EVAL_LABEL : null };
}

/** Throws unless the row's label matches its models: a free result can never be stored, read or shown without the label. */
export function assertLabelled<T extends FreeLabel & { modelIds: readonly string[] }>(r: T): T {
  const want = labelFor(r.modelIds);
  if (r.freeModel !== want.freeModel || r.label !== want.label) throw new Error("eval result free-model label does not match its models (#205)");
  return r;
}

/** A value at a bar passes. No bar means nothing to miss. */
export function computePassed(r: Pick<EvalResultInput, "value" | "barMin" | "barMax">): boolean {
  return (r.barMin === null || r.value >= r.barMin - EPS) && (r.barMax === null || r.value <= r.barMax + EPS);
}

const clampLimit = (n?: number) => Math.min(Math.max(1, Math.floor(n ?? LIST_LIMIT.default)), LIST_LIMIT.max);
const byTime = (a: EvalResult, b: EvalResult) => a.at.getTime() - b.at.getTime() || a.id - b.id;
const copy = (r: EvalResult): EvalResult => ({ ...r, at: new Date(r.at), modelIds: [...r.modelIds] });

export function memoryEvalResultStore(): EvalResultStore {
  const rows: EvalResult[] = [];
  let id = 0;
  return {
    async upsert(r) {
      assertLabelled(r);
      const i = rows.findIndex((x) => x.evalId === r.evalId && x.metric === r.metric && x.packRef === r.packRef && x.at.getTime() === r.at.getTime());
      if (i >= 0) {
        rows[i] = copy({ ...r, id: rows[i]!.id });
        return { created: false };
      }
      rows.push(copy({ ...r, id: ++id }));
      return { created: true };
    },
    async list(o = {}) {
      return rows
        .filter((x) => (o.evalId === undefined || x.evalId === o.evalId) && (o.metric === undefined || x.metric === o.metric) && (o.runEnv === undefined || x.runEnv === o.runEnv))
        .sort(byTime).slice(0, clampLimit(o.limit)).map(copy);
    },
  };
}

/** The only part of a pool the store needs, so tests can pass a fake. */
export type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> };

const COLUMNS = "eval_id, metric, value, bar_min, bar_max, passed, prompt_fingerprint, model_ids, git_sha, run_env, pack_ref, at, free_model, label";
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export function pgEvalResultStore(pool: Queryable): EvalResultStore {
  return {
    async upsert(r) {
      assertLabelled(r);
      const res = await pool.query(
        `INSERT INTO app.eval_results (${COLUMNS}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::text[],$9,$10,$11,$12,$13,$14) ` +
          "ON CONFLICT (eval_id, metric, pack_ref, at) DO UPDATE SET value = EXCLUDED.value, bar_min = EXCLUDED.bar_min, bar_max = EXCLUDED.bar_max, " +
          "passed = EXCLUDED.passed, prompt_fingerprint = EXCLUDED.prompt_fingerprint, model_ids = EXCLUDED.model_ids, git_sha = EXCLUDED.git_sha, " +
          "run_env = EXCLUDED.run_env, free_model = EXCLUDED.free_model, label = EXCLUDED.label RETURNING (xmax = 0) AS inserted",
        [r.evalId, r.metric, r.value, r.barMin, r.barMax, r.passed, r.promptFingerprint, r.modelIds, r.gitSha, r.runEnv, r.packRef, r.at, r.freeModel, r.label],
      );
      return { created: res.rows[0]?.inserted === true };
    },
    async list(o = {}) {
      const res = await pool.query(
        `SELECT id, ${COLUMNS} FROM app.eval_results WHERE ($1::text IS NULL OR eval_id = $1) AND ($2::text IS NULL OR metric = $2) ` +
          "AND ($3::text IS NULL OR run_env = $3) ORDER BY at, id LIMIT $4",
        [o.evalId ?? null, o.metric ?? null, o.runEnv ?? null, clampLimit(o.limit)],
      );
      return res.rows.map((x): EvalResult => assertLabelled({
        id: Number(x.id), evalId: x.eval_id, metric: x.metric, value: Number(x.value), barMin: num(x.bar_min), barMax: num(x.bar_max),
        passed: x.passed === true, promptFingerprint: x.prompt_fingerprint ?? null, modelIds: Array.isArray(x.model_ids) ? x.model_ids : [],
        gitSha: x.git_sha ?? null, runEnv: x.run_env, packRef: x.pack_ref, at: new Date(x.at), freeModel: x.free_model === true, label: x.label ?? null,
      }));
    },
  };
}

/** Validates at the boundary, computes `passed`, de-duplicates model ids, then upserts. Throws on anything that is not a clean result. */
export async function recordEvalResult(store: EvalResultStore, input: EvalResultInput): Promise<{ created: boolean }> {
  const r = EvalResultInputSchema.parse(input);
  const modelIds = [...new Set(r.modelIds)];
  return store.upsert({ ...r, modelIds, passed: computePassed(r), ...labelFor(modelIds) });
}

export type TrendFlag = "bar_miss" | "drop";
/** `higher` with bar_min only, `lower` with bar_max only, otherwise unknown and no drop is flagged. */
export type Direction = "higher" | "lower" | null;
export type TrendPoint = {
  at: Date;
  value: number;
  barMin: number | null;
  barMax: number | null;
  passed: boolean;
  previous: number | null;
  delta: number | null;
  flags: TrendFlag[];
  modelIds: string[];
  promptFingerprint: string | null;
  label: typeof FREE_EVAL_LABEL | null;
};
export type MetricTrend = {
  evalId: string; metric: string; runEnv: RunEnv; packRef: string; freeModel: boolean; label: typeof FREE_EVAL_LABEL | null;
  direction: Direction; points: TrendPoint[]; latest: TrendPoint;
};

export function directionOf(r: Pick<EvalResultInput, "barMin" | "barMax">): Direction {
  if (r.barMin !== null && r.barMax === null) return "higher";
  if (r.barMax !== null && r.barMin === null) return "lower";
  return null;
}

/**
 * Pure. Groups rows into series by (eval_id, metric, run_env, pack_ref, free_model), so a ci_fixture run is never compared with a
 * live run, one class pack with another (C6 of ADR #179), nor a free-model run with a Bedrock run (#205: free series and points carry
 * FREE_EVAL_LABEL, and a free row without it throws), orders each
 * series by time (then id) and flags each point: `bar_miss` when it did not pass, `drop` when it is worse than the previous point of
 * the series by more than `tolerance`. The bars of the latest point decide the direction of the series.
 */
export function trend(results: readonly EvalResult[], opts: { tolerance?: number } = {}): MetricTrend[] {
  const tolerance = Math.max(0, opts.tolerance ?? 0);
  const groups = new Map<string, EvalResult[]>();
  for (const r of results) {
    assertLabelled(r);
    const k = `${r.evalId}\u0000${r.metric}\u0000${r.runEnv}\u0000${r.packRef}\u0000${r.freeModel}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.keys()].sort().map((k) => {
    const rows = [...groups.get(k)!].sort(byTime);
    const last = rows[rows.length - 1]!;
    const direction = directionOf(last);
    const worse = (a: number, b: number) => (direction === "higher" ? b - a : a - b); // > 0 when a is worse than b
    const points = rows.map((r, i): TrendPoint => {
      const previous = i > 0 ? rows[i - 1]!.value : null;
      const flags: TrendFlag[] = [];
      if (!r.passed) flags.push("bar_miss");
      if (direction !== null && previous !== null && worse(r.value, previous) > tolerance + EPS) flags.push("drop");
      return {
        at: r.at, value: r.value, barMin: r.barMin, barMax: r.barMax, passed: r.passed, previous,
        delta: previous === null ? null : r.value - previous, flags, modelIds: r.modelIds, promptFingerprint: r.promptFingerprint,
        label: r.label,
      };
    });
    return {
      evalId: last.evalId, metric: last.metric, runEnv: last.runEnv, packRef: last.packRef, freeModel: last.freeModel, label: last.label,
      direction, points, latest: points[points.length - 1]!,
    };
  });
}
