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
export type ClaimResult = { kind: "new" | "resumed"; runId: string; attempt: number } | { kind: "duplicate"; runId: string; status: RunStatus };
export type DayCost = { day: string; runs: number; calls: number; inputTokens: number; outputTokens: number; costUsd: number | null };

export type SignalQuery = { labels?: Signal["label"][]; fitOnly?: boolean; withEvidence?: boolean; limit: number };
export const MAX_SIGNALS = 200;

/** Every method is scoped by project id. */
export interface ListenerStore {
  /** One run per (project, run key). An expired lease or a failed run is taken over; anything else is a duplicate. */
  claimRun(r: { projectId: string; runKey: string; windowFrom: Date; windowTo: Date; now: Date; leaseMs: number }): Promise<ClaimResult>;
  /** Extends the lease of the attempt that holds the run. False means another attempt took it over: stop without writing. */
  renewLease(runId: string, projectId: string, attempt: number, now: Date, leaseMs: number): Promise<boolean>;
  lastFinishedWindowEnd(projectId: string): Promise<Date | undefined>;
  /** True only for a job that finished ('done'); failed and blocked jobs are retried on a resume or a re-fire in the same hour. */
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
  /** Read for the insight modes: the project's signals, oldest first. `withEvidence` keeps only signals that carry an evidence id. */
  signals(projectId: string, q: SignalQuery): Promise<Signal[]>;
  noteClassifyFailure(projectId: string, postId: string): Promise<void>;
  getPost(projectId: string, postId: string): Promise<Post | undefined>;
  getCached(projectId: string, cacheKey: string): Promise<ClassifierOutput | undefined>;
  putCached(projectId: string, cacheKey: string, model: string, out: ClassifierOutput): Promise<void>;
  /** Only the attempt that holds the run may write its result; a stale attempt gets false and changes nothing. */
  finishRun(runId: string, projectId: string, attempt: number, f: RunFinish): Promise<boolean>;
  getRun(projectId: string, runId: string): Promise<RunRecord | undefined>;
  costPerDay(projectId: string, from: Date, to: Date): Promise<DayCost[]>;
}

/** A post whose classification failed this many times is left alone (it would otherwise block newer posts at the head of the queue). */
export const MAX_CLASSIFY_ATTEMPTS = 3;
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
  const runs = new Map<string, RunRecord & { leaseUntil: Date; attempt: number }>();
  const fails = new Map<string, number>();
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
        runs.set(id, { id, projectId: r.projectId, runKey: r.runKey, windowFrom: r.windowFrom, windowTo: r.windowTo, status: "running", counts: {}, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null, quote: null, log: [], startedAt: r.now, leaseUntil: new Date(r.now.getTime() + r.leaseMs), attempt: 1 });
        return { kind: "new", runId: id, attempt: 1 };
      }
      if (cur.status === "failed" || (cur.status === "running" && cur.leaseUntil.getTime() < r.now.getTime())) {
        cur.status = "running"; cur.leaseUntil = new Date(r.now.getTime() + r.leaseMs); cur.finishedAt = undefined; cur.attempt += 1;
        return { kind: "resumed", runId: cur.id, attempt: cur.attempt };
      }
      return { kind: "duplicate", runId: cur.id, status: cur.status };
    },
    async renewLease(id, p, attempt, now, leaseMs) {
      const r = runs.get(id);
      if (!r || r.projectId !== p || r.attempt !== attempt || r.status !== "running") return false;
      r.leaseUntil = new Date(now.getTime() + leaseMs);
      return true;
    },
    async lastFinishedWindowEnd(p) {
      const ends = [...runs.values()].filter((r) => r.projectId === p && r.status === "done").map((r) => r.windowTo.getTime());
      return ends.length ? new Date(Math.max(...ends)) : undefined;
    },
    async jobDone(p, k) { return jobs.get(`${p}\0${k}`)?.status === "done"; },
    async recordJob(j) { const k = `${j.projectId}\0${j.jobKey}`; if (jobs.get(k)?.status !== "done") jobs.set(k, j); }, // a finished job is never overwritten; a failed one is replaced by its retry
    async knownExternal(p, source, ids) {
      const want = new Set(ids);
      return new Set([...posts.values()].filter((x) => x.projectId === p && x.source === source && want.has(x.externalId)).map((x) => x.externalId));
    },
    async jobTotals(p, runId) {
      const js = [...jobs.values()].filter((j) => j.projectId === p && j.runId === runId);
      return { jobs: js.length, newRows: js.reduce((a, j) => a + j.newRows, 0), fetched: js.reduce((a, j) => a + j.fetched, 0) };
    },
    async unclassifiedPosts(p, limit) {
      return [...posts.values()].filter((x) => x.projectId === p && !signals.has(`${p}\0${x.id}`) && (fails.get(x.id) ?? 0) < MAX_CLASSIFY_ATTEMPTS).sort((a, b) => (a.firstSeenAt < b.firstSeenAt ? -1 : a.firstSeenAt > b.firstSeenAt ? 1 : a.id < b.id ? -1 : 1)).slice(0, limit);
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
    async signals(p, q) {
      return [...signals.values()]
        .filter((s) => s.projectId === p && (!q.labels || q.labels.includes(s.label)) && (!q.fitOnly || s.fit) && (!q.withEvidence || s.evidenceId !== undefined))
        .slice(0, Number.isFinite(q.limit) ? Math.max(1, Math.min(Math.floor(q.limit), MAX_SIGNALS)) : 1);
    },
    async noteClassifyFailure(p, id) { if (posts.get(id)?.projectId === p) fails.set(id, (fails.get(id) ?? 0) + 1); },
    async getPost(p, id) { const x = posts.get(id); return x && x.projectId === p ? x : undefined; },
    async getCached(p, k) { return cache.get(`${p}\0${k}`); },
    async putCached(p, k, _m, out) { if (!cache.has(`${p}\0${k}`)) cache.set(`${p}\0${k}`, out); }, // same as the database: first answer wins
    async finishRun(id, p, attempt, f) {
      const r = runs.get(id);
      if (!r || r.projectId !== p) throw new Error("run not found in this project");
      if (r.attempt !== attempt) return false;
      Object.assign(r, { status: f.status, stopReason: f.stopReason, counts: f.counts, calls: f.calls, inputTokens: f.inputTokens, outputTokens: f.outputTokens, costUsd: f.costUsd, quote: f.quote, log: f.log, finishedAt: f.now });
      return true;
    },
    async getRun(p, id) { const r = runs.get(id); if (!r || r.projectId !== p) return undefined; const { leaseUntil: _l, ...rest } = r; return rest; },
    async costPerDay(p, from, to) {
      return aggregateDays([...runs.values()].filter((r) => r.projectId === p && r.startedAt >= from && r.startedAt < to));
    },
  };
}
