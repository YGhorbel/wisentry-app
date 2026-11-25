// H10: eval history and trend. One row per metric per eval run in app.eval_results (migration 0035): numbers, model ids and the
// prompt-lock hash only. No prompt text, no output text, no emails, no keys: the schema refuses anything that is not a short label.
import { z } from "zod";

/** `area.name`, for example `report.sentenceUnsupportedRate`. Letters and digits only, so no sentence can be stored as a name. */
export const METRIC_RE = /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/;
/** A role label such as `writer` or `verifier`. */
export const ROLE_RE = /^[a-z][a-zA-Z0-9]{0,39}$/;
/** A model id such as `bedrock/moonshotai.kimi-k2.5`. No spaces and no `@`, so neither text nor an email fits. */
export const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/;
export const LOCK_HASH_RE = /^[0-9a-f]{64}$/;

export const EvalResultInputSchema = z.strictObject({
  runAt: z.date(),
  metric: z.string().max(80).regex(METRIC_RE),
  value: z.number(),
  /** Which way is better. A bar is a minimum when higher is better and a maximum when lower is better. */
  better: z.enum(["higher", "lower"]),
  bar: z.number().nullable(),
  modelIds: z.record(z.string().regex(ROLE_RE), z.string().regex(MODEL_ID_RE)).refine((m) => Object.keys(m).length <= 8, "at most 8 model roles"),
  promptLockHash: z.string().regex(LOCK_HASH_RE),
});
export type EvalResultInput = z.infer<typeof EvalResultInputSchema>;
export type EvalResult = EvalResultInput & { id: number };

export type ListOptions = { metric?: string; limit?: number };
export const LIST_LIMIT = { default: 1000, max: 5000 } as const;

export interface EvalResultStore {
  /** Appends one result. `created` is false when the same metric is already recorded for the same run time. */
  append(r: EvalResultInput): Promise<{ created: boolean }>;
  /** Results oldest run first (ties by id), optionally one metric only. */
  list(opts?: ListOptions): Promise<EvalResult[]>;
}

const clampLimit = (n?: number) => Math.min(Math.max(1, Math.floor(n ?? LIST_LIMIT.default)), LIST_LIMIT.max);
const byRun = (a: EvalResult, b: EvalResult) => a.runAt.getTime() - b.runAt.getTime() || a.id - b.id;

export function memoryEvalResultStore(): EvalResultStore {
  const rows: EvalResult[] = [];
  let id = 0;
  return {
    async append(r) {
      if (rows.some((x) => x.metric === r.metric && x.runAt.getTime() === r.runAt.getTime())) return { created: false };
      rows.push({ ...r, runAt: new Date(r.runAt), modelIds: { ...r.modelIds }, id: ++id });
      return { created: true };
    },
    async list(opts = {}) {
      return rows.filter((x) => opts.metric === undefined || x.metric === opts.metric).sort(byRun).slice(0, clampLimit(opts.limit))
        .map((x) => ({ ...x, runAt: new Date(x.runAt), modelIds: { ...x.modelIds } }));
    },
  };
}

/** The only part of a pool the store needs, so tests can pass a fake. */
export type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> };

export function pgEvalResultStore(pool: Queryable): EvalResultStore {
  return {
    async append(r) {
      const res = await pool.query(
        "INSERT INTO app.eval_results (run_at, metric, value, better, bar, model_ids, prompt_lock_hash) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7) ON CONFLICT (metric, run_at) DO NOTHING RETURNING id",
        [r.runAt, r.metric, r.value, r.better, r.bar, JSON.stringify(r.modelIds), r.promptLockHash],
      );
      return { created: res.rowCount === 1 };
    },
    async list(opts = {}) {
      const res = await pool.query(
        "SELECT id, run_at, metric, value, better, bar, model_ids, prompt_lock_hash FROM app.eval_results WHERE ($1::text IS NULL OR metric = $1) ORDER BY run_at, id LIMIT $2",
        [opts.metric ?? null, clampLimit(opts.limit)],
      );
      return res.rows.map((x): EvalResult => ({
        id: Number(x.id), runAt: new Date(x.run_at), metric: x.metric, value: Number(x.value), better: x.better,
        bar: x.bar === null ? null : Number(x.bar), modelIds: x.model_ids ?? {}, promptLockHash: x.prompt_lock_hash,
      }));
    },
  };
}

/** Validates at the boundary, then appends. Throws on anything that is not a clean result. */
export async function recordEvalResult(store: EvalResultStore, input: EvalResultInput): Promise<{ created: boolean }> {
  return store.append(EvalResultInputSchema.parse(input));
}

export type TrendFlag = "bar_miss" | "drop";
export type TrendPoint = {
  runAt: Date;
  value: number;
  bar: number | null;
  previous: number | null;
  delta: number | null;
  flags: TrendFlag[];
  modelIds: Record<string, string>;
  promptLockHash: string;
};
export type MetricTrend = { metric: string; better: "higher" | "lower"; points: TrendPoint[]; latest: TrendPoint };

const EPS = 1e-9;

/**
 * Pure. Groups results by metric, orders each group by run time (then id), and flags each point:
 * `bar_miss` when the value is on the worse side of its bar (a value at the bar passes), `drop` when it is worse than the previous run of
 * the same metric by more than `tolerance`. The direction of the latest result decides "worse" for the whole metric.
 */
export function trend(results: readonly EvalResult[], opts: { tolerance?: number } = {}): MetricTrend[] {
  const tolerance = Math.max(0, opts.tolerance ?? 0);
  const groups = new Map<string, EvalResult[]>();
  for (const r of results) groups.set(r.metric, [...(groups.get(r.metric) ?? []), r]);
  return [...groups.keys()].sort().map((metric) => {
    const rows = [...groups.get(metric)!].sort(byRun);
    const better = rows[rows.length - 1]!.better;
    const worse = (a: number, b: number) => (better === "higher" ? b - a : a - b); // > 0 when a is worse than b
    const points = rows.map((r, i): TrendPoint => {
      const previous = i > 0 ? rows[i - 1]!.value : null;
      const flags: TrendFlag[] = [];
      if (r.bar !== null && worse(r.value, r.bar) > EPS) flags.push("bar_miss");
      if (previous !== null && worse(r.value, previous) > tolerance + EPS) flags.push("drop");
      return { runAt: r.runAt, value: r.value, bar: r.bar, previous, delta: previous === null ? null : r.value - previous, flags, modelIds: r.modelIds, promptLockHash: r.promptLockHash };
    });
    return { metric, better, points, latest: points[points.length - 1]! };
  });
}
