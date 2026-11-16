import type { SpendKind } from "../listener/budget";

/** One spend, ids and numbers only: never text. */
export type SpendEvent = { projectId: string; runKind: string; runId: string; kind: SpendKind; modelId?: string; inputTokens: number; outputTokens: number; usd: number; at: Date };
export type HoldResult = { ok: true } | { ok: false; reason: "monthly_cap" | "total_cap" };

export interface SpendStore {
  append(e: SpendEvent): Promise<void>;
  events(projectId: string): Promise<SpendEvent[]>;
  /** Dollars spent by one project in a UTC month ("YYYY-MM"). */
  monthSpend(projectId: string, month: string): Promise<number>;
  /** Dollars spent by all projects in a UTC month. */
  totalSpend(month: string): Promise<number>;
  /** A per-project override of the monthly limit, if one was set. */
  limit(projectId: string): Promise<number | undefined>;
  setLimit(projectId: string, maxUsd: number): Promise<void>;
  /**
   * Reserve `usd` for one run, atomically against this month's spend and the other open holds, so two runs cannot both take the last dollars.
   * Re-holding the same run replaces its hold.
   */
  hold(a: { runId: string; projectId: string; usd: number; month: string; projectCapUsd: number; totalCapUsd: number; now: Date; ttlMs: number }): Promise<HoldResult>;
  release(runId: string): Promise<void>;
}

export const monthOf = (d: Date): string => d.toISOString().slice(0, 7);

export function memorySpendStore(): SpendStore {
  const log: SpendEvent[] = [];
  const holds = new Map<string, { projectId: string; usd: number; until: number }>();
  const limits = new Map<string, number>();
  const spent = (month: string, p?: string) => log.filter((e) => monthOf(e.at) === month && (p === undefined || e.projectId === p)).reduce((s, e) => s + e.usd, 0);
  const held = (now: number, p?: string) => [...holds.values()].filter((h) => h.until > now && (p === undefined || h.projectId === p)).reduce((s, h) => s + h.usd, 0);
  return {
    async append(e) { log.push({ ...e }); },
    async events(p) { return log.filter((e) => e.projectId === p); },
    async monthSpend(p, month) { return spent(month, p); },
    async totalSpend(month) { return spent(month); },
    async limit(p) { return limits.get(p); },
    async setLimit(p, v) { limits.set(p, v); },
    async hold(a) {
      holds.delete(a.runId);
      const now = a.now.getTime();
      if (spent(a.month, a.projectId) + held(now, a.projectId) + a.usd > a.projectCapUsd + 1e-9) return { ok: false, reason: "monthly_cap" };
      if (spent(a.month) + held(now) + a.usd > a.totalCapUsd + 1e-9) return { ok: false, reason: "total_cap" };
      holds.set(a.runId, { projectId: a.projectId, usd: a.usd, until: now + a.ttlMs });
      return { ok: true };
    },
    async release(runId) { holds.delete(runId); },
  };
}
