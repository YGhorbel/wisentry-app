import { logFailure } from "../brief/log";
import type { BusinessClass } from "../registry/classes";
import { requestClassChange, type ClassChangeDeps, type ClassChangeHook } from "./class-change";
import type { FirstRun, FirstRunView } from "./first-run";
import type { ProjectStore } from "./store";

/**
 * A3 x C4: a first run that stopped on `no_class` starts again once the founder confirms the class after onboarding. The first-run panel
 * shows the Guide's class buttons; a pick comes here. The class is written only through the paths that already exist: `setClass` when no
 * class is stored (founder_confirmed), nothing when the pick is the stored class, and the `brief_change` approval (requestClassChange) when
 * it differs, so the one-change-a-day rule holds. The run is then kicked, and the kick's claim (one row per project) keeps it idempotent: a
 * second confirm answers "already" and starts nothing. Results hold ids and fixed codes only.
 * A confirm with no class is a retry (the panel's class_set state: the class was saved but the run did not start): it writes nothing and
 * kicks under the stored class, so a stale pick can never file a class change. With no stored class it kicks nothing and returns the view.
 * The retry is also the one way to run a first run again: its kick passes `retry`, so a failed run, or one left running past
 * FIRST_RUN_STALE_MS, is claimed again (atomically, in the store). A class pick never re-runs a finished or failed run.
 */
export type FirstRunClassDeps = {
  projects: Pick<ProjectStore, "businessClass" | "setClass" | "classEvents">;
  firstRun: Pick<FirstRun, "kick" | "status">;
  /** The owner accepted the current terms. Checked before any write, as the kick does. */
  allowed(projectId: string): Promise<boolean>;
  /** True once onboarding is finalized. Before that the Guide's confirm_class sets the class, not this path. */
  onboardingFinalized(projectId: string): Promise<boolean>;
  classChange: ClassChangeDeps;
  clock: () => Date;
};
export type FirstRunClassRefusal = "onboarding" | "busy" | "not_allowed" | "daily_limit";
export type FirstRunClassResult =
  | { ok: true; outcome: "started" | "already" | "no_class"; view: FirstRunView }
  | { ok: true; outcome: "change_requested" }
  | { ok: false; error: FirstRunClassRefusal };

export function createFirstRunClassConfirm(d: FirstRunClassDeps) {
  // One confirm per project at a time in this process; a second one answers busy (the claim still guards across processes).
  const inFlight = new Set<string>();
  async function confirm(projectId: string, to: BusinessClass | undefined): Promise<FirstRunClassResult> {
    if (!(await d.onboardingFinalized(projectId))) return { ok: false, error: "onboarding" };
    if (!(await d.allowed(projectId))) return { ok: false, error: "not_allowed" };
    const stored = await d.projects.businessClass(projectId);
    if (to === undefined) {
      if (stored === null) return { ok: true, outcome: "no_class", view: await d.firstRun.status(projectId) };
    } else if (stored === null) {
      if (!(await d.projects.setClass(projectId, to, d.clock()))) throw new Error("first run class: no project");
    } else if (stored !== to) {
      const r = await requestClassChange(d.classChange, { projectId, to });
      if (r.ok) return { ok: true, outcome: "change_requested" };
      // no_class and same_class mean the class moved under us between the two reads: ask again.
      return { ok: false, error: r.error === "onboarding" || r.error === "daily_limit" ? r.error : "busy" };
    }
    // Only the retry (no class) may take over a failed or stale run; a pick that lands on an existing run answers already.
    const k = await d.firstRun.kick(projectId, to === undefined ? { retry: true } : undefined);
    if (k.status === "not_allowed") return { ok: false, error: "not_allowed" };
    return { ok: true, outcome: k.status, view: await d.firstRun.status(projectId) };
  }
  /** `to` omitted: a retry under the stored class. */
  return async (projectId: string, to?: BusinessClass): Promise<FirstRunClassResult> => {
    if (inFlight.has(projectId)) return { ok: false, error: "busy" };
    inFlight.add(projectId);
    try { return await confirm(projectId, to); } finally { inFlight.delete(projectId); }
  };
}
export type FirstRunClassConfirm = ReturnType<typeof createFirstRunClassConfirm>;

/**
 * Wraps the inbox's class change hook: once an approved change is applied, a finalized project's first run is kicked, so a run that stopped
 * on no_class (or never started) starts under the new pack. A project that already has a run gets "already". A kick failure is logged
 * (step and error class only) and never fails the decision; a failed apply throws as before and kicks nothing.
 */
export function withFirstRunKick(hook: ClassChangeHook, o: { kick: (projectId: string) => Promise<unknown>; onboardingFinalized(projectId: string): Promise<boolean> }): ClassChangeHook {
  return {
    allowed: hook.allowed,
    async apply(projectId, to, now) {
      await hook.apply(projectId, to, now);
      try { if (await o.onboardingFinalized(projectId)) await o.kick(projectId); } catch (e) { logFailure("firstRun.classChangeKick", e); }
    },
  };
}
