/**
 * Studio runs (UI7, H5): row schema, formatters, the H4 upstream shapes, their mapping onto RunRow and labelled SAMPLE rows.
 * The H4 shapes mirror agents/src/studio/runs.ts (the packages share no code). A row holds ids, counts, reason ids and fixed labels only,
 * never text from a post or a founder. Step names, latency and error codes are for the dev Studio only (H25 keeps them off customer pages).
 */
import { z } from "zod";

const isoDate = z.iso.datetime();
const ErrorCode = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,79}$/);
/** Most steps one row carries; a longer upstream list is cut, never refused. */
export const RUN_STEPS_MAX = 50;
export const RunStepSchema = z.strictObject({ name: z.string().min(1).max(200), ms: z.number().int().min(0).nullable(), errorCode: ErrorCode.optional() });
export type RunStep = z.infer<typeof RunStepSchema>;
export const RUN_ROW_STATUSES = ["ok", "failed", "running", "waiting", "stopped"] as const;
export const RunRowSchema = z.strictObject({
  id: z.string().min(1).max(200),
  startedAt: isoDate,
  what: z.string().min(1).max(120),
  sources: z.number().int().min(0),
  costUsd: z.number().min(0),
  /** Null while the run has not finished. */
  durationMs: z.number().int().min(0).nullable(),
  status: z.enum(RUN_ROW_STATUSES),
  /** A stop reason id (live) or fixed words (sample). */
  failure: z.string().max(80).optional(),
  steps: z.array(RunStepSchema).max(RUN_STEPS_MAX),
});
export type RunRow = z.infer<typeof RunRowSchema>;
export const RunListSchema = z.strictObject({ rows: z.array(RunRowSchema), spendUsd: z.number().min(0), capUsd: z.number().min(0) });
export type RunList = z.infer<typeof RunListSchema>;
/** What GET /api/studio/runs/:runId answers: one row with its steps. */
export const RunDetailBodySchema = z.strictObject({ run: RunRowSchema });

/* H4 upstream shapes (agents/src/studio/runs.ts). Strict, so a stray field (a key, an email, a message) fails the whole body. */
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,199}$/;
const Reason = z.string().regex(/^[a-z][a-z0-9_]{0,59}$/);
const Key = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$/);
const Usd = z.number().finite().nonnegative();
const Count = z.number().int().nonnegative();
const Ms = z.number().int().nonnegative().nullable();
const RUN_STATUSES = ["running", "suspended", "success", "failed", "cancelled", "abandoned"] as const;
const STEP_STATUSES = ["success", "failed", "suspended", "running", "waiting", "paused", "skipped", "canceled"] as const;
/** A run id in a gateway path, as H4 accepts it. */
export const isRunId = (s: string): boolean => RUN_ID.test(s);
/** The `since` cursor H4 accepts: a full ISO 8601 date and time. */
export const SinceCursor = z.iso.datetime({ offset: true }).refine((s) => Number.isFinite(Date.parse(s)));

const UpstreamSummary = z.strictObject({
  runId: z.string().regex(RUN_ID), workflowId: z.string().min(1).max(200), runKind: z.string().min(1).max(40),
  trigger: z.enum(["schedule", "founder", "resume", "orchestrator", "dev"]), status: z.enum(RUN_STATUSES), stopReason: Reason.nullable(),
  attempt: z.number().int().min(1), startedAt: isoDate, finishedAt: isoDate.nullable(), durationMs: Ms, costUsd: Usd, sources: Count, openItems: Count,
});
export type UpstreamRunSummary = z.infer<typeof UpstreamSummary>;
export const UpstreamRunListSchema = z.strictObject({ rows: z.array(UpstreamSummary).max(50), month: z.string().regex(/^\d{4}-\d{2}$/), spendUsd: Usd, capUsd: Usd });
const UpstreamStep = z.strictObject({
  stepId: z.string().min(1).max(200), attempt: z.number().int().min(1), status: z.enum(STEP_STATUSES),
  startedAt: isoDate.nullable(), endedAt: isoDate.nullable(), durationMs: Ms, errorCode: ErrorCode.nullable(),
});
export type UpstreamRunStep = z.infer<typeof UpstreamStep>;
export const UpstreamRunDetailSchema = z.strictObject({
  run: UpstreamSummary.extend({
    parentRunId: z.string().min(1).max(200).nullable(), moduleRunId: z.string().min(1).max(200).nullable(), quoteUsd: Usd.nullable(), ceilingUsd: Usd.nullable(),
    counts: z.strictObject({ reasons: z.record(Reason, Count).optional(), sources: z.record(Key, Count).optional() }),
  }).strict(),
  steps: z.array(UpstreamStep),
  cost: z.strictObject({ usd: Usd, inputTokens: Count, outputTokens: Count, modelCalls: Count, pages: Count, paidCalls: Count }),
  inbox: z.array(z.strictObject({
    id: z.string().regex(/^inb_[a-z0-9]{20}$/), gate: z.enum(["quote", "monthly_cap", "brief_change", "alert", "day_cap", "capability_request"]),
    actions: z.array(z.enum(["approve", "decline", "raise_limit", "wait", "acknowledge", "dismiss"])).min(1).max(4),
    createdAt: isoDate, expiresAt: isoDate,
  })),
});

const STATUS: Record<UpstreamRunSummary["status"], RunRow["status"]> = {
  success: "ok", failed: "failed", running: "running", suspended: "waiting", cancelled: "stopped", abandoned: "stopped",
};

/** One H4 run (and, for the detail read, its steps) as a RunRow. Only ids, enums, numbers and times are copied. */
export function toRunRow(r: UpstreamRunSummary, steps: UpstreamRunStep[] = []): RunRow {
  return {
    id: r.runId, startedAt: r.startedAt, what: `${r.workflowId} · ${r.trigger}`.slice(0, 120), sources: r.sources, costUsd: r.costUsd,
    durationMs: r.durationMs, status: STATUS[r.status], ...(r.stopReason ? { failure: r.stopReason } : {}),
    steps: steps.slice(0, RUN_STEPS_MAX).map((s) => ({ name: s.stepId, ms: s.durationMs, ...(s.errorCode ? { errorCode: s.errorCode } : {}) })),
  };
}
export const toRunList = (b: z.infer<typeof UpstreamRunListSchema>): RunList => ({ rows: b.rows.map((r) => toRunRow(r)), spendUsd: b.spendUsd, capUsd: b.capUsd });
export const toRunDetail = (b: z.infer<typeof UpstreamRunDetailSchema>): z.infer<typeof RunDetailBodySchema> => ({ run: toRunRow(b.run, b.steps) });

export const formatRunCost = (usd: number): string => `$${usd.toFixed(2)}`;
export function formatRunSeconds(ms: number | null): string {
  if (ms === null) return "in progress";
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
}
export const runFooterLine = (r: Pick<RunRow, "sources" | "costUsd" | "durationMs">): string =>
  `${r.sources} ${r.sources === 1 ? "source" : "sources"}, ${formatRunCost(r.costUsd)}, ${formatRunSeconds(r.durationMs)}`;

/** Illustrative rows: the counts, costs and times are invented, not a claim about a real run. */
export const SAMPLE_RUNS: RunList & { sample: true } = {
  sample: true,
  spendUsd: 3.2,
  capUsd: 20,
  rows: [
    {
      id: "run_sample_1", startedAt: "2026-11-18T06:00:00.000Z", what: "[SAMPLE] Weekly monitor", sources: 31, costUsd: 0.41, durationMs: 128_000, status: "ok",
      steps: [{ name: "Search", ms: 22_000 }, { name: "Fetch", ms: 61_000 }, { name: "Verify", ms: 30_000 }, { name: "Write", ms: 15_000 }],
    },
    {
      id: "run_sample_2", startedAt: "2026-11-18T07:05:00.000Z", what: "[SAMPLE] Playground: churn", sources: 6, costUsd: 0.04, durationMs: 41_000, status: "ok",
      steps: [{ name: "Search", ms: 6_000 }, { name: "Fetch", ms: 17_000 }, { name: "Verify", ms: 11_000 }, { name: "Write", ms: 7_000 }],
    },
    {
      id: "run_sample_3", startedAt: "2026-11-16T09:00:00.000Z", what: "[SAMPLE] Visibility sweep", sources: 0, costUsd: 0, durationMs: 3_000, status: "failed",
      failure: "provider credit", steps: [{ name: "Search", ms: 3_000 }],
    },
  ],
};
