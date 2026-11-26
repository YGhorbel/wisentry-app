import type { GatePayload } from "../inbox/schema";
import { dayOf, monthOf } from "./store";
import type { CapReason } from "./project-budget";

/** Dollars a founder adds from a cap item: $5 to the project's month (P10), $1 to the project's day (H20, ADR #158 D3). */
export const MONTH_RAISE_USD = 5;
export const DAY_RAISE_USD = 1;

export type CapItem = GatePayload & { runId: string };

/**
 * The inbox item for a run refused by a money cap: one item per project and month for a month cap, per project and UTC day for a day cap
 * (the inbox opens one item per run id and gate). A project cap offers "raise limit" or "wait"; an overall cap offers "wait" only, because
 * the overall cap is the founder's setting and is not raised from a project. Ids and numbers only.
 */
export function capInboxItem(reason: CapReason, now: Date): CapItem {
  if (reason === "day_cap" || reason === "total_day_cap") {
    return {
      gate: "day_cap", runId: `cap-day-${dayOf(now)}`,
      detail: reason === "day_cap" ? { reason, raiseUsd: DAY_RAISE_USD } : { reason },
      resume: { kind: "limit", actions: reason === "day_cap" ? ["raise_limit", "wait"] : ["wait"] },
    };
  }
  return {
    gate: "monthly_cap", runId: `cap-${monthOf(now)}`, detail: { reason, raiseUsd: MONTH_RAISE_USD },
    resume: { kind: "limit", actions: reason === "total_cap" ? ["wait"] : ["raise_limit", "wait"] },
  };
}
