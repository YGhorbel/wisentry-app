import type { InboxStore } from "../inbox/store";
import { CAP_RUN_KIND, capInboxItem, inPeriod } from "./cap-inbox";
import type { SpendDeps } from "./project-budget";
import { dayRaiseHelps, projectDayCapOf } from "./raise-guard";
import { dayOf, monthOf, type SpendStore } from "./store";

export type UsageDeps = {
  store: SpendStore;
  /** Where the open day cap item is looked up. Left out, no raise or wait item is offered. */
  inbox?: Pick<InboxStore, "list">;
  /** Production caps come from spendCapsFromEnv, which sets both day caps. */
  caps: Required<SpendDeps["caps"]>;
  clock: () => Date;
};
export type CapAction = "raise_limit" | "wait";
/**
 * H22: one project's spend for Studio Settings > Usage, numbers and ids only. Days are UTC.
 * `project.capUsd` is the cap a run opens against today: the project's day cap (its own or the default) plus today's raise, never above the total.
 */
export type SpendUsage = {
  day: string; month: string;
  project: { spentUsd: number; capUsd: number; raiseUsd: number };
  total: { spentUsd: number; capUsd: number };
  /** Dollars spent by this project in the UTC month. */
  monthSpentUsd: number;
  /** `project_cap`: raise or wait. `total_cap`: wait only, also when the project cap is clamped to the total one or both have equal room left. */
  state: "ok" | "project_cap" | "total_cap";
  /**
   * Today's open day cap item: answering it (POST /inbox/:id/decide) is the raise path. Null when no run was refused today.
   * H21d: `raise_limit` is listed only while the project day cap binds; at an overall cap (day or month) or the project month cap, wait only.
   */
  capItem: { id: string; actions: CapAction[] } | null;
};

const EPS = 1e-9;

/** Reads the spend record and today's open cap item. Never writes. */
export async function readSpendUsage(deps: UsageDeps, projectId: string): Promise<SpendUsage> {
  const now = deps.clock();
  const day = dayOf(now), month = monthOf(now);
  const [projectSpent, totalSpent, monthSpent, totalMonthSpent, dl, own, open] = await Promise.all([
    deps.store.daySpend(projectId, day), deps.store.totalDaySpend(day), deps.store.monthSpend(projectId, month), deps.store.totalSpend(month),
    deps.store.dayLimit(projectId, day), deps.store.limit(projectId), deps.inbox ? deps.inbox.list(projectId, "open") : Promise.resolve([]),
  ]);
  const totalCap = deps.caps.dayTotalUsd;
  const projectCap = projectDayCapOf(dl, deps.caps);
  const base = capInboxItem("day_cap", now).runId;
  const item = open.find((x) => x.runKind === CAP_RUN_KIND && x.gate === "day_cap" && inPeriod(x.runId, base));
  const reason = item?.detail.reason;
  // A refusal below the cap (the run's hold did not fit) counts as at the cap: the item it opened says which one.
  const projectHit = projectSpent >= projectCap - EPS || reason === "day_cap";
  // At the project cap with no more room on the overall one (clamped, or equal room left on both), the overall cap binds (H21d).
  const totalHit = totalSpent >= totalCap - EPS || reason === "total_day_cap" || (projectHit && totalCap - totalSpent <= projectCap - projectSpent + EPS);
  // H21d: raise_limit only while the project day cap is what binds, whatever an older or stale item lists: at an overall cap, wait only.
  const rooms = { projectDay: projectCap - projectSpent, totalDay: totalCap - totalSpent, projectMonth: (own ?? deps.caps.projectUsd) - monthSpent, totalMonth: deps.caps.totalUsd - totalMonthSpent };
  const raiseOk = !totalHit && dayRaiseHelps(reason, rooms);
  const actions = (item?.resume.actions ?? []).filter((a): a is CapAction => a === "wait" || (a === "raise_limit" && raiseOk));
  return {
    day, month,
    project: { spentUsd: projectSpent, capUsd: projectCap, raiseUsd: dl.raiseUsd },
    total: { spentUsd: totalSpent, capUsd: totalCap },
    monthSpentUsd: monthSpent,
    state: totalHit ? "total_cap" : projectHit ? "project_cap" : "ok",
    capItem: item && actions.length > 0 ? { id: item.id, actions } : null,
  };
}
