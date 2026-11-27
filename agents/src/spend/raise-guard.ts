import type { InboxItem } from "../inbox/schema";
import { capInboxItem, inPeriod } from "./cap-inbox";
import type { SpendDeps } from "./project-budget";
import { dayOf, monthOf, type DayLimit, type SpendStore } from "./store";

const EPS = 1e-9;
/** Dollars left on each cap a run opens against: today's project and overall day caps, this month's project and overall caps. */
export type CapRooms = { projectDay: number; totalDay: number; projectMonth: number; totalMonth: number };
type Caps = SpendDeps["caps"];

/** The project day cap a run opens against (H20): its own or the default, plus today's raise, never above the overall day cap. */
export const projectDayCapOf = (dl: DayLimit, caps: Caps): number =>
  Math.min((dl.maxUsd ?? caps.dayProjectUsd ?? Infinity) + dl.raiseUsd, caps.dayTotalUsd ?? Infinity);

/**
 * H21d: true when a day raise can lift the cap that binds: the item was opened for the project day cap, and that cap has strictly less
 * room left than every other one. At the overall day cap, the overall month cap or the project month cap (or a tie with one of them)
 * a raise cannot help, so "wait" is the only action. Legacy or stale items that list raise_limit for another reason get false.
 */
export function dayRaiseHelps(reason: unknown, r: CapRooms): boolean {
  if (reason !== "day_cap") return false;
  return [r.totalDay, r.projectMonth, r.totalMonth].every((x) => x > EPS && r.projectDay < x - EPS);
}

/** Reads the rooms left now for one project. Never writes. */
export async function readCapRooms(store: SpendStore, caps: Caps, projectId: string, now: Date): Promise<CapRooms> {
  const day = dayOf(now), month = monthOf(now);
  const [dayP, dayT, monthP, monthT, dl, own] = await Promise.all([
    store.daySpend(projectId, day), store.totalDaySpend(day), store.monthSpend(projectId, month), store.totalSpend(month),
    store.dayLimit(projectId, day), store.limit(projectId),
  ]);
  return {
    projectDay: projectDayCapOf(dl, caps) - dayP, totalDay: (caps.dayTotalUsd ?? Infinity) - dayT,
    projectMonth: (own ?? caps.projectUsd) - monthP, totalMonth: caps.totalUsd - monthT,
  };
}

/**
 * H21d: whether answering raise_limit on a cap item may go ahead. A day item must be today's and opened for the project day cap, and
 * that cap must still be what binds; a month item must be for the project month cap, never the overall one. Throws if the store fails.
 */
export async function raiseAllowed(store: SpendStore, caps: Caps, item: Pick<InboxItem, "gate" | "runId" | "detail" | "projectId">, now: Date): Promise<boolean> {
  if (item.gate === "monthly_cap") return item.detail.reason === "monthly_cap";
  if (item.gate !== "day_cap" || item.detail.reason !== "day_cap" || !inPeriod(item.runId, capInboxItem("day_cap", now).runId)) return false;
  return dayRaiseHelps(item.detail.reason, await readCapRooms(store, caps, item.projectId, now));
}
