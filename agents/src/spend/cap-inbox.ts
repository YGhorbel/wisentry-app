import { logFailure } from "../brief/log";
import type { GatePayload } from "../inbox/schema";
import type { InboxStore } from "../inbox/store";
import { dayOf, monthOf } from "./store";
import type { CapReason } from "./project-budget";

/** Dollars a founder adds from a cap item: $5 to the project's month (P10), $1 to the project's day (H20, ADR #158 D3). */
export const MONTH_RAISE_USD = 5;
export const DAY_RAISE_USD = 1;

export type CapItem = GatePayload & { runId: string };
/**
 * H21: the run kind every cap item is opened under, whatever kind of run was refused (report, insight, listener, monitor, enrich, ...).
 * The inbox opens one item per project, run kind, run id and gate, so a shared kind keeps one item per project and period: one answer
 * covers every refused run, and a day raise cannot be taken once per kind of run.
 */
export const CAP_RUN_KIND = "spend_cap";

/**
 * The inbox item for a run refused by a money cap: one item per project and month for a month cap, per project and UTC day for a day cap
 * (the inbox opens one item per run id and gate). A project cap offers "raise limit" or "wait"; an overall cap offers "wait" only, because
 * the overall cap is the founder's setting and is not raised from a project. Ids and numbers only.
 */
export function capInboxItem(reason: CapReason, now: Date): CapItem {
  // #192 Q5: a Linkup day cap has its own day item (`cap-linkup-day-YYYY-MM-DD`), wait only: no raise lifts a Linkup cap.
  if (reason === "linkup_day_cap" || reason === "linkup_total_day_cap") {
    return { gate: "day_cap", runId: `cap-linkup-day-${dayOf(now)}`, detail: { reason }, resume: { kind: "limit", actions: ["wait"] } };
  }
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

/** What openCapItem needs from the inbox. */
export type CapInbox = Pick<InboxStore, "open" | "list" | "get" | "decide">;
/** Who closes a cap item that a later refusal replaced (decided_by). */
export const CAP_REPLACED_BY = "system";
/** Answered items looked past in one period before giving up: each answer is one raise, and the overall caps end the raises long before. */
const MAX_ITEMS_PER_PERIOD = 100;

/** The item's run id in its period: the first is `cap-day-YYYY-MM-DD` (or `cap-YYYY-MM`), the next ones `...#2`, `...#3`. */
const nthRunId = (base: string, n: number): string => (n === 1 ? base : `${base}#${n}`);
export const inPeriod = (runId: string, base: string): boolean => runId === base || runId.startsWith(`${base}#`);

/**
 * H21: opens the cap item for a refused run. Called by openProjectBudget, so every run that opens a budget through spend deps with an inbox
 * gets it. Never throws: a failed write is logged by step and error class only, and the refusal stands.
 *
 * H21b: at most one cap item is open per project, gate and period, and it offers what the latest refusal allows. An open item for the
 * same reason is kept. An open item for the other reason (wait only at an overall cap, raise or wait at a project cap) is cancelled and a
 * fresh one opened. An answered item (raised, waited, expired, cancelled) is never reused, so a new refusal opens the next item of the
 * period, and one item never gives a second raise.
 */
export async function openCapItem(inbox: CapInbox, projectId: string, reason: CapReason, now: Date): Promise<void> {
  try {
    const want = capInboxItem(reason, now);
    const open = (await inbox.list(projectId, "open")).filter((x) => x.runKind === CAP_RUN_KIND && x.gate === want.gate && inPeriod(x.runId, want.runId));
    if (open.some((x) => x.detail.reason === want.detail.reason)) return;
    for (const x of open) await inbox.decide(projectId, x.id, "cancelled", CAP_REPLACED_BY, now);
    for (let n = 1; n <= MAX_ITEMS_PER_PERIOD; n++) {
      const r = await inbox.open({ projectId, runKind: CAP_RUN_KIND, now, ...want, runId: nthRunId(want.runId, n) });
      if (r.created || (await inbox.get(projectId, r.id))?.status === "open") return; // open already: another refusal opened it just now
    }
    logFailure("spend.cap_inbox", new RangeError("too many cap items in one period"));
  } catch (e) {
    logFailure("spend.cap_inbox", e);
  }
}
