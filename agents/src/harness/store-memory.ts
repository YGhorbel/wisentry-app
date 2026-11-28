import { AbandonStale, DEFAULT_LIST_LIMIT, ListOptions, ProjectId, PruneSteps, RunFinish, RunStart, StepRow, type AbandonedRun, type RunCost, type RunRecord, type RunStepsPruneStore, type RunStore, type RunSweepStore } from "./store";

/**
 * An in-memory run store with the same rules as the pg store. Costs come from `costs` when given (there is no spend log here). `clock` stamps the
 * progress time on resume and on step writes, as `now()` does in Postgres.
 */
export function memoryRunStore(o: { costs?: (projectId: string, runId: string) => RunCost | undefined; clock?: () => Date } = {}): RunStore & RunSweepStore & RunStepsPruneStore {
  const clock = o.clock ?? (() => new Date());
  const runs = new Map<string, RunRecord>();
  const steps = new Map<string, StepRow[]>();
  const beat = new Map<string, Date>(); // heartbeat_at (0038), kept off the record as in the pg store
  const own = (projectId: string, runId: string) => { ProjectId.parse(projectId); const r = runs.get(runId); return r && r.projectId === projectId ? r : undefined; };
  const copy = (r: RunRecord): RunRecord => ({ ...r, counts: structuredClone(r.counts) });
  const startOrder = (a: StepRow, b: StepRow) => (a.startedAt?.getTime() ?? Infinity) - (b.startedAt?.getTime() ?? Infinity) || a.stepId.localeCompare(b.stepId) || a.attempt - b.attempt;
  return {
    async start(input) {
      const r = RunStart.parse(input);
      if (runs.has(r.runId)) return { created: false };
      runs.set(r.runId, { ...r, status: "running", attempt: 1, counts: {} });
      beat.set(r.runId, r.startedAt);
      return { created: true };
    },
    async finish(projectId, runId, input) {
      const f = RunFinish.parse(input);
      const r = own(projectId, runId);
      if (!r || r.status === "abandoned") return false;
      r.status = f.status;
      if (f.stopReason) r.stopReason = f.stopReason; else delete r.stopReason;
      r.counts = structuredClone(f.counts ?? {});
      if (f.status === "suspended") delete r.finishedAt; else r.finishedAt = f.finishedAt;
      return true;
    },
    async resume(projectId, runId) {
      const r = own(projectId, runId);
      if (!r || (r.status !== "suspended" && r.status !== "running")) return false;
      r.status = "running"; r.attempt += 1; delete r.finishedAt; beat.set(runId, clock());
      return true;
    },
    async get(projectId, runId) { const r = own(projectId, runId); return r && copy(r); },
    async list(projectId, input = {}) {
      ProjectId.parse(projectId);
      const l = ListOptions.parse(input);
      return [...runs.values()].filter((r) => r.projectId === projectId && (!l.since || r.startedAt >= l.since))
        .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime()).slice(0, l.limit ?? DEFAULT_LIST_LIMIT).map(copy);
    },
    async putSteps(projectId, runId, input) {
      const rows = input.map((s) => StepRow.parse(s));
      if (!own(projectId, runId)) return;
      const list = steps.get(runId) ?? [];
      for (const s of rows) {
        const i = list.findIndex((x) => x.stepId === s.stepId && x.attempt === s.attempt);
        if (i >= 0) list[i] = { ...s }; else list.push({ ...s });
      }
      steps.set(runId, list);
      if (rows.length) beat.set(runId, clock());
    },
    async steps(projectId, runId) { return own(projectId, runId) ? [...(steps.get(runId) ?? [])].sort(startOrder).map((s) => ({ ...s })) : []; },
    async cost(projectId, runId) { ProjectId.parse(projectId); return o.costs?.(projectId, runId); },
    async abandonStale(input) {
      const a = AbandonStale.parse(input);
      // No await between the check and the write, so two sweeps in one process never claim the same row.
      const stale = [...runs.values()].filter((r) => r.status === "running" && (beat.get(r.runId) ?? r.startedAt) < a.before)
        .sort((x, y) => x.startedAt.getTime() - y.startedAt.getTime()).slice(0, a.limit);
      return stale.map((r): AbandonedRun => {
        r.status = "abandoned"; r.stopReason = a.stopReason; r.finishedAt = a.now;
        return { runId: r.runId, projectId: r.projectId, ...(r.moduleRunId ? { moduleRunId: r.moduleRunId } : {}) };
      });
    },
    async pruneSteps(input) {
      const o = PruneSteps.parse(input);
      let deleted = 0;
      for (const [runId, list] of steps) {
        const started = runs.get(runId)?.startedAt;
        const keep = list.filter((s) => {
          const age = s.endedAt ?? s.startedAt ?? started;
          if (deleted >= o.limit || !age || age >= o.before) return true;
          deleted += 1;
          return false;
        });
        steps.set(runId, keep);
      }
      return deleted;
    },
  };
}
