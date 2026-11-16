import { newInsightRunId, GapSchema, InsightSchema, ThemeSchema, type Gap, type Insight, type InsightMode, type InsightRunRecord, type InsightRunStatus, type Theme } from "./schema";

export type StartRun = { projectId: string; mode: InsightMode; quote: unknown; status?: Extract<InsightRunStatus, "running" | "suspended">; now: Date };
export type FinishRun = {
  status: Exclude<InsightRunStatus, "running" | "suspended">; stopReason?: string; counts: Record<string, number>; calls: number;
  inputTokens: number; outputTokens: number; costUsd: number | null; gaps: Gap[]; now: Date;
};
export const MAX_GAPS = 200;

/** Every method is scoped by project id; a row of another project is simply absent. */
export interface InsightStore {
  startRun(r: StartRun): Promise<string>;
  saveThemes(projectId: string, runId: string, themes: Theme[]): Promise<void>;
  saveInsights(projectId: string, runId: string, ins: Insight[]): Promise<void>;
  /** Also moves a suspended run on (resume). Counts, tokens and gaps are replaced. */
  finishRun(projectId: string, runId: string, f: FinishRun): Promise<void>;
  setRunStatus(projectId: string, runId: string, status: Extract<InsightRunStatus, "running" | "suspended">): Promise<void>;
  getRun(projectId: string, runId: string): Promise<InsightRunRecord | undefined>;
  /** Reaper (finding 67b): runs still `running` that started before the cutoff belong to a process that died. They become `failed` with the reason `restarted`. Suspended runs wait for a person and are left alone. Returns how many. */
  failStale(cutoff: Date, now: Date): Promise<number>;
  getThemes(projectId: string, runId: string): Promise<Theme[]>;
  getInsights(projectId: string, runId: string): Promise<Insight[]>;
}

export function checkOwn<T extends { projectId: string }>(projectId: string, rows: T[]): void {
  for (const r of rows) if (r.projectId !== projectId) throw new Error("row belongs to another project");
}
export const cleanGaps = (gaps: Gap[]): Gap[] => gaps.slice(0, MAX_GAPS).map((g) => GapSchema.parse(g));

export function memoryInsightStore(): InsightStore {
  const runs = new Map<string, InsightRunRecord>();
  const themes = new Map<string, Theme[]>();
  const insights = new Map<string, Insight[]>();
  const key = (p: string, r: string) => `${p}\0${r}`;
  return {
    async startRun(r) {
      const id = newInsightRunId();
      runs.set(key(r.projectId, id), { id, projectId: r.projectId, mode: r.mode, status: r.status ?? "running", quote: r.quote, counts: {}, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null, gaps: [], startedAt: r.now });
      return id;
    },
    async saveThemes(projectId, runId, ts) {
      const parsed = ts.map((t) => ThemeSchema.parse(t));
      checkOwn(projectId, parsed);
      if (!runs.has(key(projectId, runId))) throw new Error("run not found in this project");
      themes.set(key(projectId, runId), parsed);
    },
    async saveInsights(projectId, runId, ins) {
      const parsed = ins.map((i) => InsightSchema.parse(i));
      checkOwn(projectId, parsed);
      if (!runs.has(key(projectId, runId))) throw new Error("run not found in this project");
      insights.set(key(projectId, runId), parsed);
    },
    async finishRun(projectId, runId, f) {
      const r = runs.get(key(projectId, runId));
      if (!r) throw new Error("run not found in this project");
      if (r.status !== "running" && r.status !== "suspended") throw new Error("run is already finished");
      Object.assign(r, { status: f.status, stopReason: f.stopReason, counts: f.counts, calls: f.calls, inputTokens: f.inputTokens, outputTokens: f.outputTokens, costUsd: f.costUsd, gaps: cleanGaps(f.gaps), finishedAt: f.now });
    },
    async setRunStatus(projectId, runId, status) {
      const r = runs.get(key(projectId, runId));
      if (!r) throw new Error("run not found in this project");
      if (r.status !== "suspended") throw new Error("run is not suspended"); // only a suspended run can be resumed
      r.status = status;
    },
    async failStale(cutoff, now) {
      let n = 0;
      for (const r of runs.values()) if (r.status === "running" && r.startedAt < cutoff) { Object.assign(r, { status: "failed", stopReason: "restarted", finishedAt: now }); n++; }
      return n;
    },
    async getRun(projectId, runId) { const r = runs.get(key(projectId, runId)); return r && { ...r }; },
    async getThemes(projectId, runId) { return [...(themes.get(key(projectId, runId)) ?? [])]; },
    async getInsights(projectId, runId) { return [...(insights.get(key(projectId, runId)) ?? [])]; },
  };
}
