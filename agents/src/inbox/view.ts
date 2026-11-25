import { logFailure } from "../brief/log";
import { readCapRooms } from "../spend/raise-guard";
import type { InboxItem } from "./schema";
import type { InboxDeps } from "./service";

/**
 * #177 item 4: what GET /inbox shows for one item. Ids only, never the raw user id of whoever answered.
 * `decidedBy`: "you" for the person asking, "someone_else" for another person on the project, "wisentry" when the system closed it
 * (expired, or replaced by a newer cap item). Open items name nobody.
 */
export type DecidedBy = "you" | "someone_else" | "wisentry";
/** Shown on open quotes only, the one gate where approving starts paid work. Null means not known: never shown as $0. */
export type ItemCost = { estimateUsd: number | null; dayLeftUsd: number | null };

const SYSTEM = "system";
const decidedByOf = (i: InboxItem, userId: string): DecidedBy | undefined => {
  // Q3: an outcome is set by Wisentry only, also on a `seen` item that stays open. A founder who withdraws later is named instead.
  if (i.outcome && (!i.decidedBy || i.decidedBy === SYSTEM)) return "wisentry";
  if (i.status === "open") return undefined;
  if (!i.decidedBy || i.decidedBy === SYSTEM) return "wisentry";
  return i.decidedBy === userId ? "you" : "someone_else";
};

/** The quote's own estimate: `costUsd` from the insight quote, `usd` from older items. Only a positive finite number counts. */
export function estimateOf(detail: InboxItem["detail"]): number | null {
  for (const k of ["costUsd", "usd"] as const) {
    const v = detail[k];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  }
  return null;
}

/** Dollars left today for this project: the smaller of the project and overall day cap rooms, at least 0. Null with no day cap or on a read failure. */
export async function dayLeftOf(svc: Pick<InboxDeps, "spend" | "caps" | "clock">, projectId: string): Promise<number | null> {
  try {
    const r = await readCapRooms(svc.spend, svc.caps, projectId, svc.clock());
    const left = Math.min(r.projectDay, r.totalDay);
    return Number.isFinite(left) ? Math.max(0, left) : null;
  } catch (e) { logFailure("inbox.list.cost", e); return null; }
}

const needsCost = (i: InboxItem) => i.status === "open" && i.gate === "quote";

/** Builds the list reply. The spend record is read once per list, and only when an open quote is in it. */
export async function inboxView(svc: Pick<InboxDeps, "spend" | "caps" | "clock">, items: InboxItem[], who: { userId: string; projectId: string }) {
  const dayLeftUsd = items.some(needsCost) ? await dayLeftOf(svc, who.projectId) : null;
  return items.map((i) => {
    const by = decidedByOf(i, who.userId);
    return {
      id: i.id, gate: i.gate, detail: i.detail, actions: i.resume.actions, status: i.status, runKind: i.runKind, runId: i.runId, createdAt: i.createdAt, expiresAt: i.expiresAt,
      ...(i.decidedAt ? { decidedAt: i.decidedAt } : {}),
      ...(by ? { decidedBy: by } : {}),
      ...(i.outcome ? { outcome: i.outcome } : {}),
      ...(needsCost(i) ? { cost: { estimateUsd: estimateOf(i.detail), dayLeftUsd } satisfies ItemCost } : {}),
    };
  });
}
