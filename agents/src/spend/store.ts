import type { RunCost } from "../harness/store";
import type { SpendKind } from "../listener/budget";

/** One spend, ids and numbers only: never text. */
export type SpendEvent = {
  projectId: string; runKind: string; runId: string; kind: SpendKind; modelId?: string; inputTokens: number; outputTokens: number; usd: number; at: Date;
  /** H18: the Mastra workflow run the spend belongs to (spend_events.wf_run_id, read by app.run_costs). Absent for old rows and runs outside a workflow. */
  wfRunId?: string;
};
export type HoldResult = { ok: true } | { ok: false; reason: "day_cap" | "total_day_cap" | "monthly_cap" | "total_cap" };
/** A project's day settings (H20): its own day cap if one was set, and the dollars added for one UTC day from the inbox (0 on any other day). */
export type DayLimit = { maxUsd?: number; raiseUsd: number };
export type HoldInput = {
  runId: string; projectId: string; usd: number;
  /** The UTC day ("YYYY-MM-DD") and the two day caps, checked before the month caps. */
  day: string; projectDayCapUsd: number; totalDayCapUsd: number;
  month: string; projectCapUsd: number; totalCapUsd: number; now: Date; ttlMs: number;
};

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
  /** Dollars spent by one project on a UTC day ("YYYY-MM-DD"). */
  daySpend(projectId: string, day: string): Promise<number>;
  /** Dollars spent by all projects on a UTC day. */
  totalDaySpend(day: string): Promise<number>;
  dayLimit(projectId: string, day: string): Promise<DayLimit>;
  /** A per-project override of the day cap. Leaves the monthly limit as it is. */
  setDayLimit(projectId: string, maxUsd: number): Promise<void>;
  /** Adds `usd` to the project's cap for that UTC day only. A raise on another day replaces the old one, which no longer counts. */
  raiseDay(projectId: string, day: string, usd: number): Promise<void>;
  /**
   * Reserve `usd` for one run, atomically against today's and this month's spend and the other open holds, so two runs cannot both take the last dollars.
   * Checks the total day cap, the project day cap, the project month cap, then the total month cap. Every live hold counts toward the day.
   * H21c: the total day cap comes first, so when both day caps are full the refusal is total_day_cap (wait only), not day_cap (raise).
   * Re-holding the same run replaces its hold.
   */
  hold(a: HoldInput): Promise<HoldResult>;
  release(runId: string): Promise<void>;
}

/** H18: what the app.run_costs view (0035) returns for one workflow run of one project, over events already read. Undefined when the run has none. */
export function runCostOf(events: SpendEvent[], projectId: string, wfRunId: string): RunCost | undefined {
  const mine = events.filter((e) => e.projectId === projectId && e.wfRunId === wfRunId);
  if (mine.length === 0) return undefined;
  const n = (k: SpendKind) => mine.filter((e) => e.kind === k).length;
  const sum = (f: (e: SpendEvent) => number) => mine.reduce((s, e) => s + f(e), 0);
  return { usd: sum((e) => e.usd), inputTokens: sum((e) => e.inputTokens), outputTokens: sum((e) => e.outputTokens), modelCalls: n("model"), pages: n("page"), paidCalls: n("paid") };
}

export const monthOf = (d: Date): string => d.toISOString().slice(0, 7);
export const dayOf = (d: Date): string => d.toISOString().slice(0, 10);

export function memorySpendStore(): SpendStore {
  const log: SpendEvent[] = [];
  const holds = new Map<string, { projectId: string; usd: number; until: number }>();
  const limits = new Map<string, number>();
  const dayCaps = new Map<string, number>();
  const raises = new Map<string, { day: string; usd: number }>();
  const sumBy = (period: (d: Date) => string, key: string, p?: string) => log.filter((e) => period(e.at) === key && (p === undefined || e.projectId === p)).reduce((s, e) => s + e.usd, 0);
  const spent = (month: string, p?: string) => sumBy(monthOf, month, p);
  const spentDay = (day: string, p?: string) => sumBy(dayOf, day, p);
  const held = (now: number, p?: string) => [...holds.values()].filter((h) => h.until > now && (p === undefined || h.projectId === p)).reduce((s, h) => s + h.usd, 0);
  return {
    async append(e) { log.push({ ...e }); },
    async events(p) { return log.filter((e) => e.projectId === p); },
    async monthSpend(p, month) { return spent(month, p); },
    async totalSpend(month) { return spent(month); },
    async limit(p) { return limits.get(p); },
    async setLimit(p, v) { limits.set(p, v); },
    async daySpend(p, day) { return spentDay(day, p); },
    async totalDaySpend(day) { return spentDay(day); },
    async dayLimit(p, day) {
      const max = dayCaps.get(p), r = raises.get(p);
      return { ...(max !== undefined ? { maxUsd: max } : {}), raiseUsd: r?.day === day ? r.usd : 0 };
    },
    async setDayLimit(p, v) { dayCaps.set(p, v); },
    async raiseDay(p, day, usd) { const r = raises.get(p); raises.set(p, { day, usd: (r?.day === day ? r.usd : 0) + usd }); },
    async hold(a) {
      holds.delete(a.runId);
      const now = a.now.getTime();
      if (spentDay(a.day) + held(now) + a.usd > a.totalDayCapUsd + 1e-9) return { ok: false, reason: "total_day_cap" };
      if (spentDay(a.day, a.projectId) + held(now, a.projectId) + a.usd > a.projectDayCapUsd + 1e-9) return { ok: false, reason: "day_cap" };
      if (spent(a.month, a.projectId) + held(now, a.projectId) + a.usd > a.projectCapUsd + 1e-9) return { ok: false, reason: "monthly_cap" };
      if (spent(a.month) + held(now) + a.usd > a.totalCapUsd + 1e-9) return { ok: false, reason: "total_cap" };
      holds.set(a.runId, { projectId: a.projectId, usd: a.usd, until: now + a.ttlMs });
      return { ok: true };
    },
    async release(runId) { holds.delete(runId); },
  };
}
