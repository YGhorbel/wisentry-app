import { RUN_STATUSES, type RunStatus } from "../harness/store";

/**
 * H9 (ADR #158 D4): the run latency summary for internal ops, as pure functions over app.runs, app.run_steps and app.run_costs rows.
 * Output holds names, numbers and codes only: a run id, a run kind, a status, a step id, an error code, counts, milliseconds and dollars.
 * Every name and code is checked against the pattern the store writes it with; anything else prints as `invalid`, so a row that somehow
 * carries message text, a prompt or an email never reaches the output. Fields other than the ones below are never read.
 */
export type ObsRun = { runId: string; runKind: string; status: RunStatus; startedAt: Date };
export type ObsStep = { runId: string; stepId: string; attempt: number; status: string; startedAt?: Date; endedAt?: Date; errorCode?: string };
export type ObsCost = { runId: string; usd: number };
export type ObsRows = { runs: ObsRun[]; steps: ObsStep[]; costs: ObsCost[] };

/** Reads the rows for runs started at or after `since` (one project when given). The CLI injects it; pg is one implementation. */
export interface ObsReader {
  read(o: { since: Date; projectId?: string }): Promise<ObsRows>;
}

export type RunSummary = {
  runId: string; runKind: string; status: string; stepCount: number;
  totalMs?: number; slowest?: { stepId: string; ms: number }; errorCodes: string[];
};
export type KindSummary = {
  runKind: string; runs: number; timed: number; failed: number; open: number;
  p50Ms?: number; p95Ms?: number; costUsd: number; costRuns: number;
};
export type Report = { days: number; totalRuns: number; kinds: KindSummary[]; runs: RunSummary[] };

export const DEFAULT_DAYS = 7;
export const INVALID = "invalid";
const DAY_MS = 86_400_000;
/** The step id pattern of harness/run-steps.ts; Mastra run ids (uuids) match it too. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
/** run_kind is at most 40 characters (0035). */
const KIND = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,39}$/;
/** The error_code CHECK of 0035. */
const CODE = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const OPEN: readonly string[] = ["running", "suspended"];

const safe = (re: RegExp, v: unknown) => (typeof v === "string" && re.test(v) ? v : INVALID);
const ms = (d: unknown) => (d instanceof Date && Number.isFinite(d.getTime()) ? d.getTime() : undefined);
const status = (v: unknown) => ((RUN_STATUSES as readonly unknown[]).includes(v) ? (v as string) : INVALID);

/** Nearest rank: the smallest value with at least p% of the values at or below it. Undefined for an empty list. */
export function percentile(values: number[], p: number): number | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

/**
 * One run from its step rows. stepCount counts rows (a step that ran again on a resume counts again). totalMs is the sum, per attempt, of the
 * span from the first step start to the last step end, over steps with both times: the wait between a suspend and its resume is not latency.
 * The slowest step is the longest timed row (ties go to the lower step id). Error codes are listed once each, sorted.
 */
export function runSummary(run: ObsRun, steps: ObsStep[]): RunSummary {
  const mine = steps.filter((s) => s.runId === run.runId);
  const spans = new Map<number, { start: number; end: number }>();
  let slowest: RunSummary["slowest"];
  for (const s of mine) {
    const start = ms(s.startedAt), end = ms(s.endedAt);
    if (start === undefined || end === undefined || end < start) continue;
    const a = spans.get(s.attempt);
    spans.set(s.attempt, a ? { start: Math.min(a.start, start), end: Math.max(a.end, end) } : { start, end });
    const stepId = safe(NAME, s.stepId), d = end - start;
    if (!slowest || d > slowest.ms || (d === slowest.ms && stepId < slowest.stepId)) slowest = { stepId, ms: d };
  }
  const codes = new Set(mine.filter((s) => s.errorCode !== undefined && s.errorCode !== null).map((s) => safe(CODE, s.errorCode)));
  return {
    runId: safe(NAME, run.runId), runKind: safe(KIND, run.runKind), status: status(run.status), stepCount: mine.length,
    ...(spans.size ? { totalMs: [...spans.values()].reduce((t, x) => t + (x.end - x.start), 0) } : {}),
    ...(slowest ? { slowest } : {}), errorCodes: [...codes].sort(),
  };
}

const inWindow = (runs: ObsRun[], now: Date, days: number) => {
  const since = now.getTime() - days * DAY_MS;
  return runs.filter((r) => (ms(r.startedAt) ?? -Infinity) >= since);
};

function byRun<T extends { runId: string }>(rows: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(r.runId, [...(m.get(r.runId) ?? []), r]);
  return m;
}

/**
 * Per run kind over the last `days` days, sorted by kind. p50 and p95 are over finished runs with a total time; `open` counts running and
 * suspended runs, which have no final time yet. Cost is the sum of run_costs.usd over the kind's runs in the window.
 */
export function kindSummaries(runs: ObsRun[], steps: ObsStep[], costs: ObsCost[], o: { now: Date; days?: number }): KindSummary[] {
  const stepsOf = byRun(steps), costsOf = byRun(costs);
  const groups = new Map<string, { runs: number; times: number[]; failed: number; open: number; costUsd: number; costRuns: number }>();
  for (const r of inWindow(runs, o.now, o.days ?? DEFAULT_DAYS)) {
    const s = runSummary(r, stepsOf.get(r.runId) ?? []);
    const g = groups.get(s.runKind) ?? { runs: 0, times: [], failed: 0, open: 0, costUsd: 0, costRuns: 0 };
    g.runs++;
    if (s.status === "failed") g.failed++;
    if (OPEN.includes(s.status)) g.open++;
    else if (s.totalMs !== undefined) g.times.push(s.totalMs);
    const c = (costsOf.get(r.runId) ?? []).map((x) => Number(x.usd)).filter((x) => Number.isFinite(x));
    if (c.length) { g.costRuns++; g.costUsd += c.reduce((t, x) => t + x, 0); }
    groups.set(s.runKind, g);
  }
  return [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([runKind, g]) => {
    const p50 = percentile(g.times, 50), p95 = percentile(g.times, 95);
    return {
      runKind, runs: g.runs, timed: g.times.length, failed: g.failed, open: g.open,
      ...(p50 !== undefined ? { p50Ms: p50 } : {}), ...(p95 !== undefined ? { p95Ms: p95 } : {}), costUsd: g.costUsd, costRuns: g.costRuns,
    };
  });
}

/** The kinds over the window and the newest `limit` runs in it (newest first, then by run id). */
export function buildReport(rows: ObsRows, o: { now: Date; days?: number; limit: number }): Report {
  const days = o.days ?? DEFAULT_DAYS;
  const runs = inWindow(rows.runs, o.now, days);
  const stepsOf = byRun(rows.steps);
  const newest = [...runs].sort((a, b) => (ms(b.startedAt)! - ms(a.startedAt)!) || (a.runId < b.runId ? -1 : 1)).slice(0, o.limit);
  return {
    days, totalRuns: runs.length, kinds: kindSummaries(runs, rows.steps, rows.costs, { now: o.now, days }),
    runs: newest.map((r) => runSummary(r, stepsOf.get(r.runId) ?? [])),
  };
}

const n = (v: number | undefined) => (v === undefined ? "-" : String(v));

/** One line per kind, then one per run, as key=value pairs. */
export function formatReport(r: Report): string[] {
  return [
    `obs-report: days=${r.days} runs=${r.totalRuns} kinds=${r.kinds.length}`,
    ...r.kinds.map((k) => `kind=${k.runKind} runs=${k.runs} timed=${k.timed} failed=${k.failed} open=${k.open} p50_ms=${n(k.p50Ms)} p95_ms=${n(k.p95Ms)} cost_usd=${k.costUsd.toFixed(6)} cost_runs=${k.costRuns}`),
    ...r.runs.map((x) => `run=${x.runId} kind=${x.runKind} status=${x.status} steps=${x.stepCount} total_ms=${n(x.totalMs)} slowest=${x.slowest ? `${x.slowest.stepId}:${x.slowest.ms}` : "-"} errors=${x.errorCodes.length ? x.errorCodes.join(",") : "-"}`),
  ];
}
