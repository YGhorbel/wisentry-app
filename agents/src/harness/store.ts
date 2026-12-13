import { z } from "zod";
import { PACK_REF_RE } from "../registry/classes";

/**
 * H1 (ADR #158 D1): the run record for every Mastra workflow run. Ids, enums, numbers and times only: never page text, model output, emails or
 * idea text. Both stores validate every write with the schemas below, so a message or a free-text label cannot reach a row.
 * run_steps rows are kept 30 days (founder decision, 2026-11-18), swept in-process on the startSweeper pattern by H3, never by a cron job.
 */
export const RUN_STEPS_RETENTION_DAYS = 30;

export const RUN_TRIGGERS = ["schedule", "founder", "resume", "orchestrator", "dev"] as const;
export const RUN_STATUSES = ["running", "suspended", "success", "failed", "cancelled", "abandoned"] as const;
/** Mastra's StepResult statuses (`@mastra/core` workflows/types.d.ts). */
export const STEP_STATUSES = ["success", "failed", "suspended", "running", "waiting", "paused", "skipped", "canceled"] as const;
export type RunTrigger = (typeof RUN_TRIGGERS)[number];
export type RunStatus = (typeof RUN_STATUSES)[number];
export type StepStatus = (typeof STEP_STATUSES)[number];

const Id = z.string().min(1).max(200);
/** A P1 reason id (reasons.ts), the same pattern the database CHECK holds. */
const ReasonCode = z.string().regex(/^[a-z][a-z0-9_]{0,59}$/, "a reason id, never text");
/** A reason id or an `Error.name`: never an error message. */
const ErrorCode = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,79}$/, "an error code, never a message");
/** A registry id (registry/schema.ts). */
const SourceId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$/, "a registry id, never text");
const Count = z.number().int().nonnegative();
const Usd = z.number().finite().nonnegative();

export const RunCounts = z.object({ reasons: z.record(ReasonCode, Count).optional(), sources: z.record(SourceId, Count).optional() }).strict();
export type RunCounts = z.infer<typeof RunCounts>;

export const RunStart = z.object({
  runId: Id, projectId: Id, workflowId: Id, runKind: z.string().min(1).max(40), trigger: z.enum(RUN_TRIGGERS),
  parentRunId: Id.optional(), moduleRunId: Id.optional(), quoteUsd: Usd.optional(), ceilingUsd: Usd.optional(), startedAt: z.date(),
  /** C3 of ADR #179: the class pack the run started under (`b2b@1`), the same pattern as the 0041 CHECK. Absent when the class read failed. */
  packRef: z.string().regex(PACK_REF_RE, "a pack ref, never text").optional(),
}).strict();
export type RunStart = z.infer<typeof RunStart>;

/** What a finished (or suspended) run writes. `running` is not a finish; `suspended` keeps no end time. */
export const RunFinish = z.object({
  status: z.enum(RUN_STATUSES).exclude(["running"]), stopReason: ReasonCode.optional(), counts: RunCounts.optional(), finishedAt: z.date(),
}).strict();
export type RunFinish = z.infer<typeof RunFinish>;

export type RunRecord = RunStart & { status: RunStatus; stopReason?: string; counts: RunCounts; attempt: number; finishedAt?: Date };

export const StepRow = z.object({
  stepId: Id, attempt: z.number().int().min(1), status: z.enum(STEP_STATUSES), startedAt: z.date().optional(), endedAt: z.date().optional(), errorCode: ErrorCode.optional(),
}).strict();
export type StepRow = z.infer<typeof StepRow>;

/** One run's spend, from the app.run_costs view (spend_events tagged with the workflow run id). */
export type RunCost = { usd: number; inputTokens: number; outputTokens: number; modelCalls: number; pages: number; paidCalls: number };

export const ProjectId = Id;
export const ListOptions = z.object({ since: z.date().optional(), limit: z.number().int().min(1).max(500).optional() }).strict();
export type ListOptions = z.infer<typeof ListOptions>;
export const DEFAULT_LIST_LIMIT = 100;

/** Every read and write is scoped by project: another project's run id reads as missing and is never changed. */
export interface RunStore {
  /** Inserts the `running` row at attempt 1. A second start of the same run id changes nothing. */
  start(r: RunStart): Promise<{ created: boolean }>;
  /**
   * Writes the status, stop reason and counts. False when the project has no such run, or when the run is `abandoned` (H3): the abandon sweep
   * already released its hold and ended it, so a late onFinish from a process that was only slow never reopens or relabels it.
   */
  finish(projectId: string, runId: string, f: RunFinish): Promise<boolean>;
  /** A suspended (or still running) run starts again: status `running`, attempt + 1, no end time. False when it already ended or is not this project's. */
  resume(projectId: string, runId: string): Promise<boolean>;
  get(projectId: string, runId: string): Promise<RunRecord | undefined>;
  /** Newest first, started at or after `since`. */
  list(projectId: string, o?: ListOptions): Promise<RunRecord[]>;
  /** Upserts by (run, step, attempt). Writes nothing when the project has no such run. */
  putSteps(projectId: string, runId: string, steps: StepRow[]): Promise<void>;
  /** In start order (steps with no start time last), then by step id. */
  steps(projectId: string, runId: string): Promise<StepRow[]>;
  cost(projectId: string, runId: string): Promise<RunCost | undefined>;
}

/** H19: a run the sweep marked abandoned, with the ids its spend hold may be held under. */
export type AbandonedRun = { runId: string; projectId: string; moduleRunId?: string };
export const AbandonStale = z.object({ before: z.date(), now: z.date(), stopReason: ReasonCode, limit: z.number().int().min(1).max(1000) }).strict();
export type AbandonStale = z.infer<typeof AbandonStale>;

/**
 * H19: the abandon sweep's one write, across all projects. A `running` row whose last progress (heartbeat_at, 0038, set by start, resume and
 * putSteps; started_at for rows from before 0038) is older than `before` becomes `abandoned`, with `stopReason` and the end time `now`.
 * Suspended and ended rows are never touched. Each row is claimed by one caller only, so two servers sweeping at once never both return it.
 */
export interface RunSweepStore {
  abandonStale(o: AbandonStale): Promise<AbandonedRun[]>;
}

export const PruneSteps = z.object({ before: z.date(), limit: z.number().int().min(1).max(50_000) }).strict();
export type PruneSteps = z.infer<typeof PruneSteps>;

/**
 * H3: the run_steps age sweep, across all projects. Deletes at most `limit` step rows whose age (ended_at, else started_at, else the run's
 * started_at) is older than `before`, and returns how many went. The runs rows stay.
 */
export interface RunStepsPruneStore {
  pruneSteps(o: PruneSteps): Promise<number>;
}
