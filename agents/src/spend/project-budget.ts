import { z } from "zod";
import type { Budget, Estimate, RunBudget, SpendKind, Spent } from "../listener/budget";
import { openCapItem, type CapInbox } from "./cap-inbox";
import { usdOf } from "./prices";
import { dayOf, monthOf, type SpendStore } from "./store";

export type CapReason = "day_cap" | "total_day_cap" | "monthly_cap" | "total_cap";
/** The reason a run stopped mid-way by a money cap ends with (H21): the day cap that binds, or `monthly_cap` for either month cap. */
export type StopCap = "day_cap" | "total_day_cap" | "monthly_cap";
const CAP_REASONS: readonly string[] = ["day_cap", "total_day_cap", "monthly_cap", "total_cap"] satisfies CapReason[];
/** True for a reason a money cap refused the run with: a run stopped by one is cancelled, not done or failed. */
export const isCapReason = (s: string | undefined): s is CapReason => s !== undefined && CAP_REASONS.includes(s);
export type SpendDeps = {
  store: SpendStore; clock: () => Date;
  /**
   * Defaults: dollars per project per month, and across all projects per month; then per UTC day (H20). A day cap left out is not applied,
   * so callers built before H20 refuse nothing new and keep their month reasons. Production caps come from spendCapsFromEnv, which sets both.
   */
  caps: { projectUsd: number; totalUsd: number; dayProjectUsd?: number; dayTotalUsd?: number };
  /** Used to price a model call whose estimate names no model. */
  defaultModelId?: string;
  /** H21: where a refused run opens the cap item (raise or wait). Left out (tests, local runs), a refusal opens nothing. */
  inbox?: CapInbox;
};
export type OpenInput = {
  projectId: string; runKind: string; /** The spend run id: keys the hold, one per attempt. */ runId: string;
  /** The run's quote in dollars: held for the run and the run's ceiling. */ holdUsd: number;
  /** H18: the Mastra workflow run id, written on every event as spend_events.wf_run_id. Left out (runs outside a workflow), the column stays NULL. */
  wfRunId?: string;
};
const WfRunId = z.string().min(1).max(200);
export type ProjectBudget = { ok: true; budget: Budget; /** True once a quote was refused because the run's hold or the spend record ran out: the run was stopped by the money limit. */ capped(): boolean;
  /** The reason to end a capped run with (H21): undefined until capped, then the cap with the least room left when the run opened. */ stopReason(): StopCap | undefined;
  /** Writes the last events and releases the hold. Call once, in a finally. */ close(): Promise<void> } | { ok: false; reason: CapReason; message: string };

const HOLD_TTL_MS = 60 * 60 * 1000; // a run that dies without close() frees its dollars after an hour
const money = (n: number) => `$${n.toFixed(2)}`;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** One plain message for a founder, shown when a run is refused or stopped by a monthly limit. */
export function monthlyCapMessage(reason: CapReason, limitUsd: number, now: Date): string {
  const next = MONTHS[(now.getUTCMonth() + 1) % 12];
  if (reason === "total_cap") return `Wisentry reached its overall monthly limit of ${money(limitUsd)}. Nothing more runs until 1 ${next}.`;
  return `This project reached its ${money(limitUsd)} monthly limit. Nothing more runs until 1 ${next} unless the limit is raised.`;
}

/** One plain message for a founder, shown when a run is refused by a day cap. Days are UTC, so the reset is 00:00 UTC. */
export function dayCapMessage(reason: "day_cap" | "total_day_cap", limitUsd: number): string {
  if (reason === "total_day_cap") return `Wisentry reached its overall limit of ${money(limitUsd)} for today. Nothing more runs until 00:00 UTC.`;
  return `This project reached its ${money(limitUsd)} limit for today. Nothing more runs until 00:00 UTC unless the limit is raised.`;
}

type Room = { day: string; month: string; projectDayCap: number; totalDayCap: number; projectCap: number; totalCap: number };
/**
 * H21: the cap a mid-way stop is named after: the one with the least room left (ties in the order the hold checks them: total day, project day,
 * then the months). With no day cap set only month caps can bind, so the spend record is not read.
 */
async function bindingCap(store: SpendStore, projectId: string, r: Room): Promise<StopCap> {
  if (r.projectDayCap === Infinity && r.totalDayCap === Infinity) return "monthly_cap";
  const [dayP, dayT, monthP, monthT] = await Promise.all([store.daySpend(projectId, r.day), store.totalDaySpend(r.day), store.monthSpend(projectId, r.month), store.totalSpend(r.month)]);
  // H21b: a project day cap clamped to the overall one is the overall cap, so it is not named as the project's.
  const projectDay: [StopCap, number][] = r.projectDayCap < r.totalDayCap ? [["day_cap", r.projectDayCap - dayP]] : [];
  // H21d: the total day cap comes first, as in the hold (H21c), so equal room on both day caps names total_day_cap (a raise cannot help).
  const rooms: [StopCap, number][] = [["total_day_cap", r.totalDayCap - dayT], ...projectDay, ["monthly_cap", r.projectCap - monthP], ["monthly_cap", r.totalCap - monthT]];
  return rooms.reduce((best, x) => (x[1] < best[1] ? x : best))[0];
}

const NO_CAPS: RunBudget = { maxModelCalls: Infinity, maxInputTokens: Infinity, maxOutputTokens: Infinity, maxPages: Infinity, maxPaidCalls: Infinity, maxEmbedTexts: Infinity, maxUsd: Infinity };

/**
 * P07: the monthly and daily (H20) layer above every run budget. Open it once per run, then pass `budget` as the `parent` of the run's own `createBudget`:
 * every quote is checked against the run's hold and every spend is priced and appended to the spend record.
 * Fail closed: if the record cannot be written, the next quote is refused.
 */
export async function openProjectBudget(deps: SpendDeps, input: OpenInput): Promise<ProjectBudget> {
  const wfRunId = input.wfRunId === undefined ? undefined : WfRunId.parse(input.wfRunId); // refused before any hold is taken
  const now = deps.clock();
  const month = monthOf(now);
  const day = dayOf(now);
  const projectCap = (await deps.store.limit(input.projectId)) ?? deps.caps.projectUsd;
  // H20: the project's day cap is its override (or the default) plus today's raise, never above the overall day cap.
  const totalDayCap = deps.caps.dayTotalUsd ?? Infinity;
  const dl = await deps.store.dayLimit(input.projectId, day);
  const projectDayCap = Math.min((dl.maxUsd ?? deps.caps.dayProjectUsd ?? Infinity) + dl.raiseUsd, totalDayCap);
  const binding = await bindingCap(deps.store, input.projectId, { day, month, projectDayCap, totalDayCap, projectCap, totalCap: deps.caps.totalUsd });
  const held = await deps.store.hold({
    runId: input.runId, projectId: input.projectId, usd: input.holdUsd, day, projectDayCapUsd: projectDayCap, totalDayCapUsd: totalDayCap,
    month, projectCapUsd: projectCap, totalCapUsd: deps.caps.totalUsd, now, ttlMs: HOLD_TTL_MS,
  });
  if (!held.ok) {
    // H21b: when the project day cap is clamped to the overall one (or equals it), the overall cap is what binds and a raise cannot help:
    // the refusal is total_day_cap, wait only.
    const r: CapReason = held.reason === "day_cap" && projectDayCap >= totalDayCap ? "total_day_cap" : held.reason;
    const message = r === "day_cap" || r === "total_day_cap" ? dayCapMessage(r, r === "total_day_cap" ? totalDayCap : projectDayCap) : monthlyCapMessage(r, r === "total_cap" ? deps.caps.totalUsd : projectCap, now);
    if (deps.inbox) await openCapItem(deps.inbox, input.projectId, r, now); // H21: one item per project and period, whatever kind of run
    return { ok: false, reason: r, message };
  }

  const s: Spent = { modelCalls: 0, paidCalls: 0, paidUsd: 0, pages: 0, embedTexts: 0, inputTokens: 0, outputTokens: 0 };
  let usd = 0, failed = false, capped = false;
  const pending: Promise<void>[] = [];
  const priceOf = (kind: SpendKind, e: Estimate): number => {
    if (kind === "model") return e.usd ?? usdOf(e.modelId ?? deps.defaultModelId, e.inputTokens ?? 0, e.outputTokens ?? 0);
    if (kind === "paid" || kind === "embed") return e.usd ?? 0;
    return 0;
  };
  const budget: Budget = {
    caps: NO_CAPS,
    quote: (kind, est) => {
      const fits = !failed && usd + priceOf(kind, est) <= input.holdUsd + 1e-9;
      if (!fits) capped = true;
      return fits;
    },
    spend(kind, actual) {
      const cost = priceOf(kind, actual);
      usd += cost;
      if (kind === "model") { s.modelCalls++; s.inputTokens += actual.inputTokens ?? 0; s.outputTokens += actual.outputTokens ?? 0; }
      else if (kind === "paid") { s.paidCalls++; s.paidUsd += actual.usd ?? 0; }
      else if (kind === "page") s.pages++;
      else s.embedTexts += actual.n ?? 0;
      if (cost === 0 && kind !== "model") return; // pages and free embeds cost nothing: no event
      pending.push(deps.store.append({ projectId: input.projectId, runKind: input.runKind, runId: input.runId, kind, ...(kind === "model" ? { modelId: actual.modelId ?? deps.defaultModelId } : {}), inputTokens: actual.inputTokens ?? 0, outputTokens: actual.outputTokens ?? 0, usd: cost, at: deps.clock(), ...(wfRunId ? { wfRunId } : {}) })
        .catch(() => { failed = true; }));
    },
    spent: () => ({ ...s }),
    costUsd: () => usd,
  };
  return { ok: true, budget, capped: () => capped, stopReason: () => (capped ? binding : undefined), close: async () => { await Promise.all(pending); await deps.store.release(input.runId); } };
}
