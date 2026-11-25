import { DEFAULT_LIST_LIMIT, ListOptions, ProjectId, RunFinish, RunStart, StepRow, type RunCost, type RunRecord, type RunStore } from "./store";

/** An in-memory run store with the same rules as the pg store. Costs come from `costs` when given (there is no spend log here). */
export function memoryRunStore(o: { costs?: (projectId: string, runId: string) => RunCost | undefined } = {}): RunStore {
  const runs = new Map<string, RunRecord>();
  const steps = new Map<string, StepRow[]>();
  const own = (projectId: string, runId: string) => { ProjectId.parse(projectId); const r = runs.get(runId); return r && r.projectId === projectId ? r : undefined; };
  const copy = (r: RunRecord): RunRecord => ({ ...r, counts: structuredClone(r.counts) });
  const startOrder = (a: StepRow, b: StepRow) => (a.startedAt?.getTime() ?? Infinity) - (b.startedAt?.getTime() ?? Infinity) || a.stepId.localeCompare(b.stepId) || a.attempt - b.attempt;
  return {
    async start(input) {
      const r = RunStart.parse(input);
      if (runs.has(r.runId)) return { created: false };
      runs.set(r.runId, { ...r, status: "running", attempt: 1, counts: {} });
      return { created: true };
    },
    async finish(projectId, runId, input) {
      const f = RunFinish.parse(input);
      const r = own(projectId, runId);
      if (!r) return false;
      r.status = f.status;
      if (f.stopReason) r.stopReason = f.stopReason; else delete r.stopReason;
      r.counts = structuredClone(f.counts ?? {});
      if (f.status === "suspended") delete r.finishedAt; else r.finishedAt = f.finishedAt;
      return true;
    },
    async resume(projectId, runId) {
      const r = own(projectId, runId);
      if (!r || (r.status !== "suspended" && r.status !== "running")) return false;
      r.status = "running"; r.attempt += 1; delete r.finishedAt;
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
    },
    async steps(projectId, runId) { return own(projectId, runId) ? [...(steps.get(runId) ?? [])].sort(startOrder).map((s) => ({ ...s })) : []; },
    async cost(projectId, runId) { ProjectId.parse(projectId); return o.costs?.(projectId, runId); },
  };
}
