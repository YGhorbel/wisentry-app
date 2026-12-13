import type { WorkflowErrorCallbackInfo, WorkflowFinishCallbackResult, WorkflowRunStatus, WorkflowStartCallbackInfo } from "@mastra/core/workflows";
import { logFailure } from "../brief/log";
import { PACK_REF_RE } from "../registry/classes";
import { isReasonId } from "../reasons";
import { snapshotReader, writeSteps, type StepReader, type StepTracker } from "./run-steps";
import { RUN_TRIGGERS, type RunCounts, type RunStatus, type RunStore, type RunTrigger } from "./store";

/**
 * H2 (ADR #158 D1): every Mastra workflow run gets one app.runs row. Spread `options: runRecordOptions(rec, { runKind })` into each
 * `createWorkflow({ ... })` (tests/harness-coverage.test.ts fails on one that lacks it). Callback shapes, @mastra/core 1.83 workflows/types.d.ts:
 *  - onStart(info: WorkflowStartCallbackInfo) (:338, :563): awaited before the first step; a throw REJECTS start(), so every store call here is
 *    caught. It fires only on a first start, never on resume, restart or time travel: resumes go through `resumeWithRecord`.
 *  - onFinish(result: WorkflowFinishCallbackResult) (:366, :569): success, failed, suspended and tripwire; Mastra catches its throws.
 *  - onError(info: WorkflowErrorCallbackInfo) (:398, :575): after onFinish, failed or tripwire only; here a backstop for a lost onFinish write.
 * The row holds ids, enums and counts only: never the input, the result text, step output or an error message.
 * H3: onFinish also writes the run_steps rows (run-steps.ts), before the run row. With a `tracker`, onStart and a resume put the run on the
 * step poll, which writes its live steps and so its heartbeat; onFinish takes it off first, so a late poll never lands after the final rows.
 * C3: with `packRef`, onStart writes the project's class pack ref (`b2b@1`) into app.runs.pack_ref. A resume keeps the ref of its first start.
 */
export type RunRecordDeps = {
  store: RunStore; clock?: () => Date; tracker?: StepTracker;
  /** C3 of ADR #179: the class pack ref of the project (registry/classes/run-class.ts packRefFor). A read that throws, or undefined (C4: an
   * onboarding run before the class is confirmed), writes the row without it. */
  packRef?: (projectId: string, runKind: string) => Promise<string | undefined>;
};
export type RunRecordConfig = {
  runKind: string; /** used when neither the request context nor the input names a trigger */ trigger?: RunTrigger;
  /** The run's own id (the report id) from its input, written as app.runs.module_run_id so the H19 sweep also frees a hold keyed by it. */
  moduleRunIdOf?: (input: Record<string, unknown>) => string | undefined;
  /** false: Mastra never restarts the run at boot (WorkflowOptions.autoRestartActiveRuns, types.d.ts:455), for a run that must not spend twice. */
  autoRestartActiveRuns?: false;
};

/** The request-context key a caller sets to name the trigger (a RUN_TRIGGERS value; anything else is ignored). */
export const RUN_TRIGGER_KEY = "wisentry.run_trigger";
const STEP = "harness.run_record";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isTrigger = (v: unknown): v is RunTrigger => typeof v === "string" && (RUN_TRIGGERS as readonly string[]).includes(v);

function initData(get: () => unknown): Obj | undefined {
  try { const d = get(); return isObj(d) ? d : undefined; } catch { return undefined; }
}

/** The project id from the run input: `{ projectId }` or the onboarding `{ ctx: { projectId } }`. */
export function projectIdOf(input: Obj | undefined): string | undefined {
  const p = input?.projectId ?? (isObj(input?.ctx) ? input.ctx.projectId : undefined);
  return typeof p === "string" && p.length > 0 && p.length <= 200 ? p : undefined;
}

/** Request context first, then the input's `trigger` ("schedule" | "manual"), then the workflow's own default. */
export function triggerOf(ctx: { get?: (k: string) => unknown } | undefined, input: Obj | undefined, fallback: RunTrigger): RunTrigger {
  let fromCtx: unknown;
  try { fromCtx = ctx?.get?.(RUN_TRIGGER_KEY); } catch { fromCtx = undefined; }
  if (isTrigger(fromCtx)) return fromCtx;
  if (input?.trigger === "schedule") return "schedule";
  if (input?.trigger === "manual") return "founder";
  return fallback;
}

/** Mastra's run status to ours; a successful run whose own result says failed or cancelled keeps that. Undefined: not an end state, write nothing. */
export function mapStatus(status: WorkflowRunStatus, result: unknown): Exclude<RunStatus, "running"> | undefined {
  switch (status) {
    case "success": case "bailed": {
      const inner = isObj(result) ? result.status : undefined;
      return inner === "failed" ? "failed" : inner === "cancelled" ? "cancelled" : "success";
    }
    case "failed": case "tripwire": return "failed";
    case "suspended": case "waiting": case "paused": return "suspended";
    case "canceled": return "cancelled";
    default: return undefined;
  }
}

/** `stopReason` (or the Brief's `reason`) as a P1 reason id; any other string becomes `unknown`, so free text never reaches the row. */
export function stopReasonOf(result: unknown): string | undefined {
  if (!isObj(result)) return undefined;
  const raw = result.stopReason ?? result.reason;
  if (typeof raw !== "string" || raw.length === 0) return undefined;
  return isReasonId(raw) ? raw : "unknown";
}

/** Only the result counts keyed by a reason id, as non-negative whole numbers. */
export function countsOf(result: unknown): RunCounts | undefined {
  const c = isObj(result) && isObj(result.counts) ? result.counts : undefined;
  if (!c) return undefined;
  const reasons: Record<string, number> = {};
  for (const [k, v] of Object.entries(c)) if (isReasonId(k) && typeof v === "number" && Number.isInteger(v) && v >= 0) reasons[k] = v;
  return Object.keys(reasons).length ? { reasons } : undefined;
}

async function safely(fn: () => Promise<unknown>): Promise<void> {
  try { await fn(); } catch (e) { logFailure(STEP, e); }
}

export function runRecordOptions(deps: RunRecordDeps | undefined, cfg: RunRecordConfig) {
  const now = () => (deps?.clock ?? (() => new Date()))();
  const fallback = cfg.trigger ?? "schedule";
  return {
    ...(cfg.autoRestartActiveRuns === false ? { autoRestartActiveRuns: false as const } : {}),
    onStart: async (info: WorkflowStartCallbackInfo): Promise<void> => {
      if (!deps) return;
      const input = initData(info.getInitData);
      const projectId = projectIdOf(input);
      if (!projectId) { logFailure(STEP, Object.assign(new Error("no project id"), { code: "no_project" })); return; }
      let ref: string | undefined, moduleRunId: string | undefined;
      try { moduleRunId = input && cfg.moduleRunIdOf?.(input); } catch { moduleRunId = undefined; }
      if (deps.packRef) await safely(async () => { ref = await deps.packRef!(projectId, cfg.runKind); });
      await safely(() => deps.store.start({
        runId: info.runId, projectId, workflowId: info.workflowId, runKind: cfg.runKind, trigger: triggerOf(info.requestContext, input, fallback), startedAt: now(),
        ...(ref && PACK_REF_RE.test(ref) ? { packRef: ref } : {}), // a malformed ref never costs the row
        ...(moduleRunId ? { moduleRunId } : {}),
      }));
      const read = deps.tracker && snapshotReader(info.mastra, info.workflowId, info.runId);
      if (read) deps.tracker!.track({ projectId, runId: info.runId, read });
    },
    onFinish: async (r: WorkflowFinishCallbackResult<1 | 2>): Promise<void> => {
      if (!deps) return;
      const projectId = projectIdOf(initData(r.getInitData));
      const status = mapStatus(r.status, r.result);
      if (!projectId || !status) return;
      await safely(async () => deps.tracker?.untrack(r.runId));
      await safely(async () => writeSteps(deps.store, projectId, r.runId, typeof r.steps === "function" ? await r.steps() : r.steps));
      const stopReason = status === "suspended" ? undefined : stopReasonOf(r.result);
      const counts = countsOf(r.result);
      await safely(async () => {
        if (await deps.store.finish(projectId, r.runId, { status, finishedAt: now(), ...(stopReason ? { stopReason } : {}), ...(counts ? { counts } : {}) })) return;
        // The abandon sweep ended this run while it was still going: the row stays abandoned (store.ts finish). Counted, no ids.
        if ((await deps.store.get(projectId, r.runId))?.status === "abandoned") console.info(JSON.stringify({ event: "run_finished_after_abandon" }));
      });
    },
    onError: async (e: WorkflowErrorCallbackInfo): Promise<void> => {
      if (!deps) return;
      const projectId = projectIdOf(initData(e.getInitData));
      if (!projectId) return;
      await safely(async () => {
        if ((await deps.store.get(projectId, e.runId))?.status === "running") await deps.store.finish(projectId, e.runId, { status: "failed", finishedAt: now() });
      });
    },
  };
}

/**
 * The resume path (inbox approve): onStart does not fire on resume, so the row goes back to `running` with attempt + 1 here, then the
 * workflow resumes and onFinish writes the end state. A resume that throws before it runs puts the row back to `suspended` and rethrows.
 * With a tracker and a `read` (snapshotReader), the resumed run is back on the step poll until onFinish takes it off.
 */
export async function resumeWithRecord<T>(deps: RunRecordDeps | undefined, a: { projectId: string; runId: string; read?: StepReader }, fn: () => Promise<T>): Promise<T> {
  let moved = false;
  if (deps) await safely(async () => { moved = await deps.store.resume(a.projectId, a.runId); });
  if (deps?.tracker && a.read && moved) deps.tracker.track({ projectId: a.projectId, runId: a.runId, read: a.read });
  try { return await fn(); } catch (e) {
    await safely(async () => deps?.tracker?.untrack(a.runId));
    if (deps && moved) {
      await safely(async () => {
        if ((await deps.store.get(a.projectId, a.runId))?.status === "running") await deps.store.finish(a.projectId, a.runId, { status: "suspended", finishedAt: (deps.clock ?? (() => new Date()))() });
      });
    }
    throw e;
  }
}
