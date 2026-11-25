import { logFailure } from "../brief/log";
import type { InsightStore } from "../insights/store";
import { CLASS_CHANGE_RUN_KIND, type ClassChangeHook } from "../projects/class-change";
import { BUSINESS_CLASSES, type BusinessClass } from "../registry/classes";
import { DAY_RAISE_USD } from "../spend/cap-inbox";
import type { SpendDeps } from "../spend/project-budget";
import { raiseAllowed } from "../spend/raise-guard";
import { dayOf, type SpendStore } from "../spend/store";
import { isPastTime, type ActionId as Action, type InboxItem } from "./schema";
import type { InboxStore } from "./store";

export type InboxDeps = {
  inbox: InboxStore; insights: InsightStore; spend: SpendStore;
  caps: SpendDeps["caps"];
  clock: () => Date;
  /** Continues a suspended Mastra run from its stored snapshot, so it works after a restart. */
  resumeWorkflow(a: { projectId: string; workflowId: string; runId: string; stepId: string; resumeData: Record<string, unknown> }): Promise<void>;
  /** C4: applies an approved class change item. Without it such an approval fails and the item stays open. */
  classChange?: ClassChangeHook;
};
/** `refused`: the item may not be approved now (a class change on a day the class already changed); it stays open. */
export type DecideResult = { ok: true; status: "approved" | "declined" } | { ok: false; error: "not_found" | "not_open" | "bad_action" | "refused" | "failed" };

const OUTCOME: Record<Action, "approved" | "declined"> = { approve: "approved", raise_limit: "approved", decline: "declined", wait: "declined", acknowledge: "approved", dismiss: "declined" };
const DEFAULT_RAISE_USD = 5;

/**
 * Answers one inbox item. The item is claimed first (only an open item can be decided, and only once); then what it waits for is continued.
 * If that fails the item is put back to open so the person can try again, and the failure is logged by class only.
 */
export async function decideItem(deps: InboxDeps, a: { projectId: string; userId: string; id: string; action: Action }): Promise<DecideResult> {
  const item = await deps.inbox.get(a.projectId, a.id);
  if (!item) return { ok: false, error: "not_found" };
  // An item past its time is closed, even if the reaper has not expired it yet: the reaper cancels what it waits for.
  // A request to the team has no time limit (Q3), so the founder can withdraw it whenever.
  if (isPastTime(item, deps.clock())) return { ok: false, error: "not_open" };
  if (!item.resume.actions.includes(a.action)) return { ok: false, error: "bad_action" };
  if (item.resume.kind === "limit" && a.action === "raise_limit") {
    // H21d: a raise only where it can help (the project's own cap binds), also for a stale or legacy item that still lists it. Checked
    // before the claim, so a refused raise leaves the item open for "wait".
    let allowed: boolean;
    try { allowed = await raiseAllowed(deps.spend, deps.caps, item, deps.clock()); }
    catch (e) { logFailure("inbox.decide.raise_check", e); return { ok: false, error: "failed" }; }
    if (!allowed) return { ok: false, error: "bad_action" };
  }
  let classTo: BusinessClass | null = null;
  if (item.runKind === CLASS_CHANGE_RUN_KIND && a.action === "approve") {
    // C4: at most one class change per UTC day, checked again at decision time and before the claim, so a refusal leaves the item open.
    const to = item.detail.to;
    if (typeof to !== "string" || !(BUSINESS_CLASSES as readonly string[]).includes(to)) return { ok: false, error: "bad_action" };
    classTo = to as BusinessClass;
    if (!deps.classChange) { logFailure("inbox.decide.class_change", new Error("no class change hook")); return { ok: false, error: "failed" }; }
    let allowed: boolean;
    try { allowed = await deps.classChange.allowed(a.projectId, deps.clock()); }
    catch (e) { logFailure("inbox.decide.class_check", e); return { ok: false, error: "failed" }; }
    if (!allowed) return { ok: false, error: "refused" };
  }
  if (!(await deps.inbox.decide(a.projectId, a.id, OUTCOME[a.action], a.userId, deps.clock()))) return { ok: false, error: "not_open" };
  try {
    if (classTo) {
      await deps.classChange!.apply(a.projectId, classTo, deps.clock());
    } else if (item.resume.kind === "workflow") {
      const { workflowId, runId, stepId } = item.resume;
      if (!workflowId || !runId || !stepId) throw new Error("inbox item has no workflow to continue");
      await deps.resumeWorkflow({ projectId: a.projectId, workflowId, runId, stepId, resumeData: { approve: a.action === "approve" } });
    } else if (item.resume.kind === "limit" && a.action === "raise_limit" && item.gate === "day_cap") {
      // H20: a day raise counts for the UTC day of the decision only; the cap it lifts is clamped to the overall day cap when a run opens.
      const raise = typeof item.detail.raiseUsd === "number" && item.detail.raiseUsd > 0 ? item.detail.raiseUsd : DAY_RAISE_USD;
      await deps.spend.raiseDay(a.projectId, dayOf(deps.clock()), raise);
    } else if (item.resume.kind === "limit" && a.action === "raise_limit") {
      const current = (await deps.spend.limit(a.projectId)) ?? deps.caps.projectUsd;
      const raise = typeof item.detail.raiseUsd === "number" && item.detail.raiseUsd > 0 ? item.detail.raiseUsd : DEFAULT_RAISE_USD;
      await deps.spend.setLimit(a.projectId, Math.min(current + raise, deps.caps.totalUsd)); // never above the overall limit
    }
  } catch (e) {
    logFailure("inbox.decide", e);
    await deps.inbox.reopen(a.projectId, a.id).catch((x) => logFailure("inbox.reopen", x));
    return { ok: false, error: "failed" };
  }
  return { ok: true, status: OUTCOME[a.action] };
}

const STALE_RUN_MS = 30 * 60 * 1000;
/**
 * Reaper (finding 67b), run at boot and every 10 minutes. An open item past its time is expired and the run it waits for is cancelled;
 * an insight run still `running` after 30 minutes belonged to a process that died and becomes `failed` (`restarted`).
 */
export async function reapInbox(deps: Pick<InboxDeps, "inbox" | "insights" | "clock">): Promise<{ expired: number; cancelled: number; failed: number }> {
  const now = deps.clock();
  const due: InboxItem[] = await deps.inbox.expireDue(now);
  let cancelled = 0;
  for (const i of due) {
    if (i.runKind !== "insight_explore") continue;
    try { await deps.insights.finishRun(i.projectId, i.runId, { status: "cancelled", stopReason: "expired", counts: {}, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null, gaps: [], now }); cancelled++; }
    catch (e) { logFailure("inbox.reap.cancel", e); }
  }
  const failed = await deps.insights.failStale(new Date(now.getTime() - STALE_RUN_MS), now);
  return { expired: due.length, cancelled, failed };
}

export function startInboxReaper(deps: Pick<InboxDeps, "inbox" | "insights" | "clock">, log: (l: string) => void = console.info, everyMs = 10 * 60 * 1000): () => void {
  const run = () => reapInbox(deps).then((r) => { if (r.expired || r.cancelled || r.failed) log(JSON.stringify({ event: "inbox_reap", ...r })); }, (e) => logFailure("inbox.reap", e));
  void run();
  const t = setInterval(run, everyMs); t.unref();
  return () => clearInterval(t);
}
