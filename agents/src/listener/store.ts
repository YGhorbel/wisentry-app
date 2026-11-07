import { newRunId, type ClassifierOutput, type Post, type Signal } from "./post";
import { NEAR_DUP_BITS, hamming } from "./dedup";

export type RunStatus = "running" | "done" | "cancelled" | "failed";
export type RuleCount = { rule: string; count: number };
export type JobRecord = { projectId: string; runId: string; jobKey: string; queryHash: string; source: string; page: number; status: "done" | "failed" | "blocked" | "skipped"; newRows: number; fetched: number };
export type RunFinish = {
  status: Exclude<RunStatus, "running">; stopReason?: string; counts: Record<string, number>; calls: number;
  inputTokens: number; outputTokens: number; costUsd: number | null; quote: unknown; log: RuleCount[]; now: Date;
};
export type RunRecord = {
  id: string; projectId: string; runKey: string; windowFrom: Date; windowTo: Date; status: RunStatus; stopReason?: string;
  counts: Record<string, number>; calls: number; inputTokens: number; outputTokens: number; costUsd: number | null;
  quote: unknown; log: RuleCount[]; startedAt: Date; finishedAt?: Date;
};
export type ClaimResult = { kind: "new" | "resumed"; runId: string } | { kind: "duplicate"; runId: string; status: RunStatus };
export type DayCost = { day: string; runs: number; calls: number; inputTokens: number; outputTokens: number; costUsd: number | null };

/** Every method is scoped by project id. */
export interface ListenerStore {
  /** One run per (project, run key). An expired lease or a failed run is taken over; anything else is a duplicate. */
  claimRun(r: { projectId: string; runKey: string; windowFrom: Date; windowTo: Date; now: Date; leaseMs: number }): Promise<ClaimResult>;
  lastFinishedWindowEnd(projectId: string): Promise<Date | undefined>;
  jobDone(projectId: string, jobKey: string): Promise<boolean>;
  recordJob(j: JobRecord): Promise<void>;
  /** Insert-or-ignore on (project, source, external_id). Returns the rows that were new and how many were ignored. */
  insertPosts(posts: Post[]): Promise<{ inserted: Post[]; ignored: number }>;
  /** Which of these external ids the project already holds for the source (so known threads are never fetched again). */
  knownExternal(projectId: string, source: string, externalIds: string[]): Promise<Set<string>>;
  jobTotals(projectId: string, runId: string): Promise<{ jobs: number; newRows: number; fetched: number }>;
  /** Posts of the project that have no signal yet, oldest first. A resumed run classifies what a crashed one stored. */
  unclassifiedPosts(projectId: string, limit: number): Promise<Post[]>;
  /** True when the project already holds this url or a post within the near-duplicate distance. */
  findNear(projectId: string, urlHash: string, nearHash: string): Promise<boolean>;
  saveSignal(s: Signal): Promise<void>;
  getPost(projectId: string, postId: string): Promise<Post | undefined>;
  getCached(projectId: string, cacheKey: string): Promise<ClassifierOutput | undefined>;
  putCached(projectId: string, cacheKey: string, model: string, out: ClassifierOutput): Promise<void>;
  finishRun(runId: string, projectId: string, f: RunFinish): Promise<void>;
  getRun(projectId: string, runId: string): Promise<RunRecord | undefined>;
  costPerDay(projectId: string, from: Date, to: Date): Promise<DayCost[]>;
}

export const dayOf = (d: Date): string => d.toISOString().slice(0, 10);

export function aggregateDays(runs: RunRecord[]): DayCost[] {
  const m = new Map<string, DayCost>();
  for (const r of runs) {
    if (r.status === "running") continue;
    const k = dayOf(r.startedAt);
    const cur = m.get(k) ?? { day: k, runs: 0, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null };
    cur.runs += 1; cur.calls += r.calls; cur.inputTokens += r.inputTokens; cur.outputTokens += r.outputTokens;
    if (r.costUsd !== null) cur.costUsd = (cur.costUsd ?? 0) + r.costUsd;
    m.set(k, cur);
  }
  return [...m.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
}

export function memoryListenerStore(): ListenerStore {
  const runs = new Map<string, RunRecord & { leaseUntil: Date }>();
  const jobs = new Map<string, JobRecord>();
  const posts = new Map<string, Post>();
  const signals = new Map<string, Signal>();
  const cache = new Map<string, ClassifierOutput>();
  const byKey = (p: string, k: string) => [...runs.values()].find((r) => r.projectId === p && r.runKey === k);
  return {
    async claimRun(r) {
      const cur = byKey(r.projectId, r.runKey);
      if (!cur) {
        const id = newRunId();
        runs.set(id, { id, projectId: r.projectId, runKey: r.runKey, windowFrom: r.windowFrom, windowTo: r.windowTo, status: "running", counts: {}, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null, quote: null, log: [], startedAt: r.now, leaseUntil: new Date(r.now.getTime() + r.leaseMs) });
        return { kind: "new", runId: id };
      }
      if (cur.status === "failed" || (cur.status === "running" && cur.leaseUntil.getTime() < r.now.getTime())) {
        cur.status = "running"; cur.leaseUntil = new Date(r.now.getTime() + r.leaseMs); cur.finishedAt = undefined;
        return { kind: "resumed", runId: cur.id };
      }
      return { kind: "duplicate", runId: cur.id, status: cur.status };
    },
    async lastFinishedWindowEnd(p) {
      const ends = [...runs.values()].filter((r) => r.projectId === p && r.status === "done").map((r) => r.windowTo.getTime());
      return ends.length ? new Date(Math.max(...ends)) : undefined;
    },
    async jobDone(p, k) { return jobs.has(`${p}\0${k}`); },
    async recordJob(j) { const k = `${j.projectId}\0${j.jobKey}`; if (!jobs.has(k)) jobs.set(k, j); },
    async knownExternal(p, source, ids) {
      const want = new Set(ids);
      return new Set([...posts.values()].filter((x) => x.projectId === p && x.source === source && want.has(x.externalId)).map((x) => x.externalId));
    },
    async jobTotals(p, runId) {
      const js = [...jobs.values()].filter((j) => j.projectId === p && j.runId === runId);
      return { jobs: js.length, newRows: js.reduce((a, j) => a + j.newRows, 0), fetched: js.reduce((a, j) => a + j.fetched, 0) };
    },
    async unclassifiedPosts(p, limit) {
      return [...posts.values()].filter((x) => x.projectId === p && !signals.has(`${p}\0${x.id}`)).sort((a, b) => (a.firstSeenAt < b.firstSeenAt ? -1 : a.firstSeenAt > b.firstSeenAt ? 1 : a.id < b.id ? -1 : 1)).slice(0, limit);
    },
    async insertPosts(ps) {
      const inserted: Post[] = [];
      let ignored = 0;
      for (const p of ps) {
        const dup = [...posts.values()].some((x) => x.projectId === p.projectId && x.source === p.source && x.externalId === p.externalId);
        if (dup) ignored++; else { posts.set(p.id, p); inserted.push(p); }
      }
      return { inserted, ignored };
    },
    async findNear(p, urlHash, nearHash) {
      return [...posts.values()].some((x) => x.projectId === p && (x.urlHash === urlHash || hamming(x.nearHash, nearHash) <= NEAR_DUP_BITS));
    },
    async saveSignal(s) { signals.set(`${s.projectId}\0${s.postId}`, s); },
    async getPost(p, id) { const x = posts.get(id); return x && x.projectId === p ? x : undefined; },
    async getCached(p, k) { return cache.get(`${p}\0${k}`); },
    async putCached(p, k, _m, out) { cache.set(`${p}\0${k}`, out); },
    async finishRun(id, p, f) {
      const r = runs.get(id);
      if (!r || r.projectId !== p) throw new Error("run not found in this project");
      Object.assign(r, { status: f.status, stopReason: f.stopReason, counts: f.counts, calls: f.calls, inputTokens: f.inputTokens, outputTokens: f.outputTokens, costUsd: f.costUsd, quote: f.quote, log: f.log, finishedAt: f.now });
    },
    async getRun(p, id) { const r = runs.get(id); if (!r || r.projectId !== p) return undefined; const { leaseUntil: _l, ...rest } = r; return rest; },
    async costPerDay(p, from, to) {
      return aggregateDays([...runs.values()].filter((r) => r.projectId === p && r.startedAt >= from && r.startedAt < to));
    },
  };
}
