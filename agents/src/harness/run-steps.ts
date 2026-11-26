import { logFailure } from "../brief/log";
import { RUN_STEPS_RETENTION_DAYS, STEP_STATUSES, type RunRecord, type RunStepsPruneStore, type RunStore, type StepRow, type StepStatus } from "./store";

/**
 * H3 (ADR #158 D1): app.run_steps rows from Mastra's own step results. Internal only: a step id, the attempt, a status, two times and an error
 * class. Never the payload, the output, an error message, a tripwire reason, an email or idea text. Sources, @mastra/core 1.83:
 *  - onFinish `result.steps` (workflows/types.d.ts:374): the record of StepResult (:68-164) on storage v1, an async loader on v2 (:357).
 *  - Mid-run, `Workflow.getWorkflowRunById(runId, { fields: ["steps"] })` (workflow.d.ts:511) reads the stored snapshot, whose `steps` are
 *    WorkflowStateStepResult (types.d.ts:229-247; an array for a foreach step). Mastra writes that snapshot as steps start and end.
 *  - Watch events are not used: `Run.watch()` is @internal (workflow.d.ts:807) and the step events go to the Run's own pubsub, which the
 *    workflow callbacks cannot reach.
 * The tracker polls each live run and writes its steps. putSteps stamps heartbeat_at (0038), so a live run never looks dead to the H19 sweep.
 */
const STEP = "harness.run_steps";
/** A step id as code writes it ("brief-fetch", "plan", "wf.step"); anything else is skipped, never stored. */
const STEP_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const ERROR_CODE = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
/** The poll period: well inside the 30-minute abandon window (abandon.ts). */
export const DEFAULT_STEP_POLL_MS = 5 * 60 * 1000;
/** A run tracked this long stops beating, so a run stuck in a live process is still swept. A guess: no run is meant to take hours. */
export const DEFAULT_MAX_LIVE_MS = 6 * 60 * 60 * 1000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStatus = (v: unknown): v is StepStatus => typeof v === "string" && (STEP_STATUSES as readonly string[]).includes(v);
const time = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

/** The error class only: a tripwire is `tripwire`, an `Error.name` that is an identifier stays, anything else is `Error`. */
function errorCodeOf(r: Obj): string {
  if (isObj(r.tripwire)) return "tripwire";
  const name = isObj(r.error) || r.error instanceof Error ? (r.error as { name?: unknown }).name : undefined;
  return typeof name === "string" && ERROR_CODE.test(name) ? name : "Error";
}

/** One result, or a foreach array folded into one: first start, last end, failed when any failed, else the last one's status. */
function fold(v: unknown): { status: StepStatus; start?: number; end?: number; failed?: Obj } | undefined {
  const list = (Array.isArray(v) ? v : [v]).filter((x): x is Obj => isObj(x) && isStatus(x.status));
  if (!list.length) return undefined;
  const starts = list.map((x) => time(x.startedAt)).filter((x): x is number => x !== undefined);
  const ends = list.map((x) => time(x.endedAt)).filter((x): x is number => x !== undefined);
  const failed = list.find((x) => x.status === "failed");
  return {
    status: failed ? "failed" : (list[list.length - 1]!.status as StepStatus),
    ...(starts.length ? { start: Math.min(...starts) } : {}), ...(ends.length ? { end: Math.max(...ends) } : {}), ...(failed ? { failed } : {}),
  };
}

/** Mastra's step results to rows at `attempt`. The run input (key `input`) and anything that is not a step result are skipped. */
export function stepRowsOf(steps: unknown, attempt: number): StepRow[] {
  if (!isObj(steps)) return [];
  const rows: StepRow[] = [];
  for (const [stepId, v] of Object.entries(steps)) {
    if (stepId === "input" || !STEP_ID.test(stepId)) continue;
    const f = fold(v);
    if (!f) continue;
    rows.push({
      stepId, attempt, status: f.status,
      ...(f.start !== undefined ? { startedAt: new Date(f.start) } : {}), ...(f.end !== undefined ? { endedAt: new Date(f.end) } : {}),
      ...(f.failed ? { errorCode: errorCodeOf(f.failed) } : {}),
    });
  }
  return rows;
}

const same = (a: StepRow, b: StepRow) => a.status === b.status && a.startedAt?.getTime() === b.startedAt?.getTime() && a.endedAt?.getTime() === b.endedAt?.getTime() && a.errorCode === b.errorCode;

/**
 * Writes the steps at the run's current attempt and returns the run row as read (undefined: not this project's run, nothing written). A
 * resumed run's snapshot still holds the earlier attempt's steps; one unchanged since its latest earlier row is not written again.
 */
export async function writeSteps(store: RunStore, projectId: string, runId: string, steps: unknown): Promise<RunRecord | undefined> {
  const run = await store.get(projectId, runId);
  if (!run) return undefined;
  let rows = stepRowsOf(steps, run.attempt);
  if (run.attempt > 1 && rows.length) {
    const prior = new Map<string, StepRow>();
    for (const s of await store.steps(projectId, runId)) if (s.attempt < run.attempt && s.attempt > (prior.get(s.stepId)?.attempt ?? 0)) prior.set(s.stepId, s);
    rows = rows.filter((r) => { const p = prior.get(r.stepId); return !p || !same(p, r); });
  }
  if (rows.length) await store.putSteps(projectId, runId, rows);
  return run;
}

/** Reads a live run's step results. */
export type StepReader = () => Promise<unknown>;
type MastraLike = { getWorkflowById?: (id: string) => { getWorkflowRunById: (runId: string, o: { fields: ["steps"]; withNestedWorkflows: boolean }) => Promise<{ steps?: unknown } | null> } };

/** A reader of the run's stored snapshot (steps only, not nested workflows). Undefined when there is no Mastra to read from. */
export function snapshotReader(mastra: unknown, workflowId: string, runId: string): StepReader | undefined {
  const m = mastra as MastraLike | undefined;
  if (typeof m?.getWorkflowById !== "function") return undefined;
  return async () => (await m.getWorkflowById!(workflowId).getWorkflowRunById(runId, { fields: ["steps"], withNestedWorkflows: false }))?.steps;
}

export type StepTracker = {
  track(t: { projectId: string; runId: string; read: StepReader }): void;
  /** Stops polling the run and waits for a poll already in flight, so the caller's final write lands last. */
  untrack(runId: string): Promise<void>;
  /** One pass over every tracked run (the timer calls it; tests call it directly). */
  poll(): Promise<void>;
  size(): number;
  stop(): void;
};

type Live = { projectId: string; read: StepReader; since: number; inFlight?: Promise<void> };

/**
 * Polls each tracked run every `everyMs` on one unref'd timer that runs only while a run is tracked. A run stops being tracked when its row is
 * no longer `running` (finished, suspended, abandoned) or after `maxLiveMs`. A read or store failure is logged (class and code) and retried next pass.
 */
export function createStepTracker(o: { store: RunStore; everyMs?: number; maxLiveMs?: number; clock?: () => Date }): StepTracker {
  const clock = o.clock ?? (() => new Date());
  const everyMs = o.everyMs ?? DEFAULT_STEP_POLL_MS;
  const maxLiveMs = o.maxLiveMs ?? DEFAULT_MAX_LIVE_MS;
  const live = new Map<string, Live>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let pass: Promise<void> | undefined;
  const halt = () => { if (timer) clearInterval(timer); timer = undefined; };

  const pollOne = async (runId: string, t: Live) => {
    try {
      const steps = await t.read();
      if (live.get(runId) !== t) return; // untracked (or tracked again) while reading: the finish write owns the rows now
      const run = await writeSteps(o.store, t.projectId, runId, steps);
      if ((!run || run.status !== "running") && live.get(runId) === t) live.delete(runId);
    } catch (e) { logFailure(STEP, e); }
  };

  const once = async () => {
    for (const [runId, t] of [...live]) {
      if (live.get(runId) !== t) continue;
      if (clock().getTime() - t.since > maxLiveMs) { live.delete(runId); console.info(JSON.stringify({ event: "run_steps_live_cap" })); continue; }
      t.inFlight = pollOne(runId, t);
      await t.inFlight;
    }
    if (!live.size) halt();
  };

  const poll = () => (pass ??= once().finally(() => { pass = undefined; }));

  return {
    track({ projectId, runId, read }) {
      live.set(runId, { projectId, read, since: clock().getTime() });
      if (!timer) { timer = setInterval(() => { void poll(); }, everyMs); timer.unref?.(); }
    },
    async untrack(runId) {
      const t = live.get(runId);
      live.delete(runId);
      if (!live.size) halt();
      await t?.inFlight;
    },
    poll,
    size: () => live.size,
    stop() { live.clear(); halt(); },
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The run_steps age sweep in the shape `startSweeper` (privacy/retention.ts) takes: rows older than `days` go in batches of `batch`, at most
 * `maxRows` a pass. Counts only, never ids.
 */
export function runStepsPrunable(store: RunStepsPruneStore, clock: () => Date = () => new Date(), days = RUN_STEPS_RETENTION_DAYS, batch = 5000) {
  return {
    async prune(p: { maxRows?: number; pauseMs?: number } = {}) {
      const max = p.maxRows ?? Number.MAX_SAFE_INTEGER;
      const before = new Date(clock().getTime() - days * 86_400_000);
      let deleted = 0, done = false;
      while (deleted < max) {
        const limit = Math.min(batch, max - deleted);
        const n = await store.pruneSteps({ before, limit });
        deleted += n;
        if (n < limit) { done = true; break; }
        if (p.pauseMs) await sleep(p.pauseMs);
      }
      return [{ domain: "app", table: "run_steps", deleted, done }];
    },
  };
}
