import type { InboxStore } from "../inbox/store";
import type { AlertRow } from "./run-store";

/** Alerts that reach a person sit in the inbox for a week like every other item. The detail holds ids and numbers only (a limit of 80 characters per text, none from a post). */
export const ALERT_ACTIONS = ["acknowledge", "dismiss"] as const;

/** The inbox detail for an alert: its ids, the day, and the numbers before and after (`b_*`, `a_*`). */
export function alertDetail(a: AlertRow): Record<string, string | number | boolean | null> {
  const d: Record<string, string | number | boolean | null> = { alertId: a.id, rule: a.rule, subjectKind: a.subjectKind, subjectId: a.subjectId, day: a.day, evidenceCount: a.evidenceIds.length };
  for (const [prefix, side] of [["b_", a.before], ["a_", a.after]] as const) {
    for (const [k, v] of Object.entries(side)) if (typeof v === "number" || typeof v === "boolean" || v === null) d[`${prefix}${k}`.slice(0, 40)] = v;
  }
  return d;
}

/** The `route` hook of the monitor run. One inbox item per alert (the inbox keys on project, run kind, run id and gate), so calling it twice opens one. */
export function routeAlertToInbox(inbox: Pick<InboxStore, "open">, clock: () => Date): (alert: AlertRow) => Promise<void> {
  return async (a) => {
    await inbox.open({ projectId: a.projectId, gate: "alert", runKind: "monitor_alert", runId: a.id, now: clock(), detail: alertDetail(a), resume: { kind: "none", actions: [...ALERT_ACTIONS] } });
  };
}
