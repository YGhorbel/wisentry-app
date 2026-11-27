import { z } from "zod";
import { RUN_STATUSES, RUN_TRIGGERS, STEP_STATUSES, type RunCost, type RunRecord, type RunStore, type StepRow } from "../harness/store";
import type { InboxStore } from "../inbox/store";
import { ACTIONS, GATES, type InboxItem } from "../inbox/schema";
import { monthOf, type SpendStore } from "../spend/store";

/**
 * H4 (ADR #158 D1): the Studio runs read, from app.runs, app.run_steps, app.run_costs and the run's open inbox items. Read only: nothing here
 * writes. Ids, enums, numbers and times only, so no page text, model output, email or idea text can reach a response. Every read is scoped
 * by the project the caller passes, which the route takes from the trusted headers.
 */
export type RunsDeps = {
  runs: Pick<RunStore, "list" | "get" | "steps" | "cost">;
  spend: Pick<SpendStore, "monthSpend" | "limit">;
  inbox: Pick<InboxStore, "list">;
  /** The default monthly dollars per project, used when the project has no limit of its own (spendCapsFromEnv). */
  caps: { projectUsd: number };
  clock: () => Date;
};

/** Newest runs returned by one list read. */
export const RUNS_LIST_LIMIT = 50;
/** A run id in a path: a Mastra run id (a uuid) or one of the harness ids. Anything else is a bad request, not a lookup. */
export const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,199}$/;
/** The `since` cursor: a full ISO 8601 date and time. A date alone, a number or free text is refused. */
export const SinceCursor = z.iso.datetime({ offset: true }).refine((s) => Number.isFinite(Date.parse(s)));

const Iso = z.iso.datetime();
const Code = (re: RegExp) => z.string().regex(re);
const Reason = Code(/^[a-z][a-z0-9_]{0,59}$/);
const ErrorCode = Code(/^[A-Za-z][A-Za-z0-9_]{0,79}$/);
const Key = Code(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$/);
const Usd = z.number().finite().nonnegative();
const Count = z.number().int().nonnegative();
const Ms = z.number().int().nonnegative().nullable();

export const RunSummarySchema = z.strictObject({
  runId: z.string().regex(RUN_ID), workflowId: z.string().min(1).max(200), runKind: z.string().min(1).max(40),
  trigger: z.enum(RUN_TRIGGERS), status: z.enum(RUN_STATUSES), stopReason: Reason.nullable(), attempt: z.number().int().min(1),
  startedAt: Iso, finishedAt: Iso.nullable(), durationMs: Ms,
  costUsd: Usd, sources: Count, openItems: Count,
});
export type RunSummary = z.infer<typeof RunSummarySchema>;
/** `spendUsd` and `capUsd`: this project's dollars spent in the UTC `month`, and its monthly cap. */
export const RunListSchema = z.strictObject({ rows: z.array(RunSummarySchema).max(RUNS_LIST_LIMIT), month: Code(/^\d{4}-\d{2}$/), spendUsd: Usd, capUsd: Usd });
export type RunList = z.infer<typeof RunListSchema>;

export const RunStepSchema = z.strictObject({
  stepId: z.string().min(1).max(200), attempt: z.number().int().min(1), status: z.enum(STEP_STATUSES),
  startedAt: Iso.nullable(), endedAt: Iso.nullable(), durationMs: Ms, errorCode: ErrorCode.nullable(),
});
export const RunCostSchema = z.strictObject({ usd: Usd, inputTokens: Count, outputTokens: Count, modelCalls: Count, pages: Count, paidCalls: Count });
/** An open inbox item the run waits on. Its `detail` is left out: the Inbox page shows it, the timeline needs the gate and the answers only. */
export const RunInboxSchema = z.strictObject({ id: Code(/^inb_[a-z0-9]{20}$/), gate: z.enum(GATES), actions: z.array(z.enum(ACTIONS)).min(1).max(4), createdAt: Iso, expiresAt: Iso });
export const RunDetailSchema = z.strictObject({
  run: RunSummarySchema.extend({
    parentRunId: z.string().min(1).max(200).nullable(), moduleRunId: z.string().min(1).max(200).nullable(), quoteUsd: Usd.nullable(), ceilingUsd: Usd.nullable(),
    counts: z.strictObject({ reasons: z.record(Reason, Count).optional(), sources: z.record(Key, Count).optional() }),
  }).strict(),
  steps: z.array(RunStepSchema),
  cost: RunCostSchema,
  inbox: z.array(RunInboxSchema),
});
export type RunDetail = z.infer<typeof RunDetailSchema>;

const NO_COST: RunCost = { usd: 0, inputTokens: 0, outputTokens: 0, modelCalls: 0, pages: 0, paidCalls: 0 };
const iso = (d: Date | undefined) => (d ? d.toISOString() : null);
const span = (a: Date | undefined, b: Date | undefined) => (a && b ? Math.max(0, b.getTime() - a.getTime()) : null);

/** An open item belongs to the run when it names the run, or the module run it carries, as its own run or as the run it resumes. */
const itemsOf = (open: InboxItem[], r: RunRecord) => {
  const ids = new Set([r.runId, r.moduleRunId].filter((x): x is string => !!x));
  return open.filter((i) => ids.has(i.runId) || (i.resume.runId !== undefined && ids.has(i.resume.runId)));
};

function summary(r: RunRecord, cost: RunCost | undefined, openItems: number): RunSummary {
  return {
    runId: r.runId, workflowId: r.workflowId, runKind: r.runKind, trigger: r.trigger, status: r.status, stopReason: r.stopReason ?? null, attempt: r.attempt,
    startedAt: r.startedAt.toISOString(), finishedAt: iso(r.finishedAt), durationMs: span(r.startedAt, r.finishedAt),
    costUsd: (cost ?? NO_COST).usd, sources: Object.values(r.counts.sources ?? {}).reduce((s, n) => s + n, 0), openItems,
  };
}

const step = (s: StepRow) => ({
  stepId: s.stepId, attempt: s.attempt, status: s.status, startedAt: iso(s.startedAt), endedAt: iso(s.endedAt), durationMs: span(s.startedAt, s.endedAt), errorCode: s.errorCode ?? null,
});

/** The newest runs started at or after `since`, with this month's spend header. The output is checked against RunListSchema before it leaves. */
export async function readRunList(deps: RunsDeps, projectId: string, o: { since?: Date }): Promise<RunList> {
  const now = deps.clock();
  const month = monthOf(now);
  const [rows, open, spendUsd, limit] = await Promise.all([
    deps.runs.list(projectId, { ...(o.since ? { since: o.since } : {}), limit: RUNS_LIST_LIMIT }), deps.inbox.list(projectId, "open"),
    deps.spend.monthSpend(projectId, month), deps.spend.limit(projectId),
  ]);
  const costs = await Promise.all(rows.map((r) => deps.runs.cost(projectId, r.runId)));
  return RunListSchema.parse({ rows: rows.map((r, i) => summary(r, costs[i], itemsOf(open, r).length)), month, spendUsd, capUsd: limit ?? deps.caps.projectUsd });
}

/** One run with its steps, cost and open inbox items. Undefined when the project has no such run (another project's id reads as missing). */
export async function readRunDetail(deps: RunsDeps, projectId: string, runId: string): Promise<RunDetail | undefined> {
  const r = await deps.runs.get(projectId, runId);
  if (!r) return undefined;
  const [steps, cost, open] = await Promise.all([deps.runs.steps(projectId, runId), deps.runs.cost(projectId, runId), deps.inbox.list(projectId, "open")]);
  const items = itemsOf(open, r);
  return RunDetailSchema.parse({
    run: {
      ...summary(r, cost, items.length), parentRunId: r.parentRunId ?? null, moduleRunId: r.moduleRunId ?? null, quoteUsd: r.quoteUsd ?? null, ceilingUsd: r.ceilingUsd ?? null,
      counts: { ...(r.counts.reasons ? { reasons: r.counts.reasons } : {}), ...(r.counts.sources ? { sources: r.counts.sources } : {}) },
    },
    steps: steps.map(step),
    cost: { ...NO_COST, ...cost },
    inbox: items.map((i) => ({ id: i.id, gate: i.gate, actions: i.resume.actions, createdAt: i.createdAt.toISOString(), expiresAt: i.expiresAt.toISOString() })),
  });
}
