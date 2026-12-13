import { z } from "zod";
import type { Budget, Estimate, RunBudget, SpendKind, Spent } from "../listener/budget";
import { openCapItem, type CapInbox } from "./cap-inbox";
import { usdOf } from "./prices";
import { dayOf, monthOf, type LinkupCapReason, type SpendStore } from "./store";

/** A money cap: the shared ones refuse a whole run; the Linkup ones (#192 Q5) only stop its Linkup calls, so they end a run mid-way. */
export type CapReason = "day_cap" | "total_day_cap" | "monthly_cap" | "total_cap" | LinkupCapReason;
/** The reason a run stopped mid-way by a money cap ends with (H21): the day cap that binds, `monthly_cap` for either month cap, or a Linkup cap. */
export type StopCap = "day_cap" | "total_day_cap" | "monthly_cap" | LinkupCapReason;
const CAP_REASONS: readonly string[] = ["day_cap", "total_day_cap", "monthly_cap", "total_cap", "linkup_day_cap", "linkup_total_day_cap"] satisfies CapReason[];
/** True for a reason a money cap refused the run with: a run stopped by one is cancelled, not done or failed. */
export const isCapReason = (s: string | undefined): s is CapReason => s !== undefined && CAP_REASONS.includes(s);
export type SpendDeps = {
  store: SpendStore; clock: () => Date;
  /**
   * Defaults: dollars per project per month, and across all projects per month; then per UTC day (H20). A day cap left out is not applied,
   * so callers built before H20 refuse nothing new and keep their month reasons. Production caps come from spendCapsFromEnv, which sets both.
   */
  caps: { projectUsd: number; totalUsd: number; dayProjectUsd?: number; dayTotalUsd?: number };
  /**
   * #192 Q5: Linkup dollars per project and across all projects per UTC day, on top of the shared caps; no raise or project override lifts
   * them. Left out (callers built before them), Linkup calls are capped by the shared caps only. Production sets both (linkupCapsFromEnv).
   */
  linkupCaps?: { dayProjectUsd: number; dayTotalUsd: number };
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
  /**
   * #192 Q5: the run calls Linkup, so its hold asks for Linkup room under the Linkup day caps. Fail closed: with Linkup caps set, a run that
   * did not ask gets no Linkup room, and every quote tagged `vendor: "linkup"` is refused.
   */
  linkup?: boolean;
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

/** #192 Q5: one plain message for a founder when a run's Linkup calls stop at a Linkup day cap. Other work goes on; the reset is 00:00 UTC. */
export function linkupDayCapMessage(reason: LinkupCapReason, limitUsd: number): string {
  if (reason === "linkup_total_day_cap") return `Wisentry reached its overall Linkup limit of ${money(limitUsd)} for today. No Linkup searches or page reads run until 00:00 UTC.`;
  return `This project reached its ${money(limitUsd)} Linkup limit for today. No Linkup searches or page reads run until 00:00 UTC.`;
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
    ...(deps.linkupCaps && input.linkup ? { linkup: { projectDayCapUsd: deps.linkupCaps.dayProjectUsd, totalDayCapUsd: deps.linkupCaps.dayTotalUsd } } : {}),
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
  let usd = 0, linkupUsd = 0, failed = false, capped = false;
  let stop: StopCap | undefined; // the first refusal names the stop
  const pending: Promise<void>[] = [];
  const priceOf = (kind: SpendKind, e: Estimate): number => {
    if (kind === "model") return e.usd ?? usdOf(e.modelId ?? deps.defaultModelId, e.inputTokens ?? 0, e.outputTokens ?? 0);
    if (kind === "paid" || kind === "embed") return e.usd ?? 0;
    return 0;
  };
  // #192 Q5: with Linkup caps set, Linkup dollars must fit the grant taken with the hold; a run that asked for none gets none (fail closed).
  const grant = deps.linkupCaps ? held.linkup ?? { usd: 0, reason: "linkup_day_cap" as const } : undefined;
  const isLinkup = (kind: SpendKind, e: Estimate): boolean => kind === "paid" && e.vendor === "linkup";
  const linkupStopped = (reason: LinkupCapReason): void => {
    if (!held.linkup) { console.warn(JSON.stringify({ level: "warn", step: "spend.linkup_unheld" })); return; } // a caller bug, not a cap: no item
    console.warn(JSON.stringify({ level: "warn", step: "spend.linkup_capped", reason })); // ids and rule names only
    if (deps.inbox) pending.push(openCapItem(deps.inbox, input.projectId, reason, now)); // never throws; awaited by close()
  };
  const budget: Budget = {
    caps: NO_CAPS,
    quote: (kind, est) => {
      const cost = priceOf(kind, est);
      if (failed || usd + cost > input.holdUsd + 1e-9) { capped = true; stop ??= binding; return false; }
      if (grant && isLinkup(kind, est) && linkupUsd + cost > grant.usd + 1e-9) {
        capped = true;
        if (!stop) { stop = grant.reason; linkupStopped(grant.reason); }
        return false;
      }
      return true;
    },
    spend(kind, actual) {
      const cost = priceOf(kind, actual);
      usd += cost;
      const linkup = isLinkup(kind, actual);
      if (linkup) linkupUsd += cost;
      if (kind === "model") { s.modelCalls++; s.inputTokens += actual.inputTokens ?? 0; s.outputTokens += actual.outputTokens ?? 0; }
      else if (kind === "paid") { s.paidCalls++; s.paidUsd += actual.usd ?? 0; }
      else if (kind === "page") s.pages++;
      else s.embedTexts += actual.n ?? 0;
      if (cost === 0 && kind !== "model") return; // pages and free embeds cost nothing: no event
      pending.push(deps.store.append({ projectId: input.projectId, runKind: input.runKind, runId: input.runId, kind, ...(kind === "model" ? { modelId: actual.modelId ?? deps.defaultModelId } : {}), inputTokens: actual.inputTokens ?? 0, outputTokens: actual.outputTokens ?? 0, usd: cost, at: deps.clock(), ...(wfRunId ? { wfRunId } : {}), ...(linkup ? { vendor: "linkup" as const } : {}) })
        .catch(() => { failed = true; }));
    },
    spent: () => ({ ...s }),
    costUsd: () => usd,
  };
  return { ok: true, budget, capped: () => capped, stopReason: () => (capped ? stop ?? binding : undefined), close: async () => { await Promise.all(pending); await deps.store.release(input.runId); } };
}
