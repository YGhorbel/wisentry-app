import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import type { InboxStore } from "../inbox/store";
import { BUSINESS_CLASSES, type BusinessClass } from "../registry/classes";
import { dayOf } from "../spend/store";
import type { ProjectStore } from "./store";

/**
 * C4 of ADR #179: after onboarding, the founder may change the project's class at most once per UTC day, and only through the
 * `brief_change` inbox gate. A request opens one item per project and UTC day (ids and enums only); approving it calls `setClass`, which
 * logs `founder_changed`, and the decided item is the decision-log row. Data is kept, caps are not reset, and open runs finish under the
 * pack ref they started with (app.runs.pack_ref).
 */
export const CLASS_CHANGE_RUN_KIND = "class_change";
export type ClassChangeDeps = {
  projects: Pick<ProjectStore, "businessClass" | "setClass" | "classEvents">;
  inbox: InboxStore;
  /** True while onboarding is open: the class is then set by the Guide's confirm_class, not here. */
  onboardingActive: (projectId: string) => Promise<boolean>;
  clock: () => Date;
};
export type ClassChangeRefusal = "onboarding" | "no_class" | "same_class" | "daily_limit";
export type ClassChangeResult = { ok: true; itemId: string } | { ok: false; error: ClassChangeRefusal };

/** True when the founder already changed the class on the UTC day of `now`. */
export async function changedToday(projects: ClassChangeDeps["projects"], projectId: string, now: Date): Promise<boolean> {
  const day = dayOf(now);
  return (await projects.classEvents(projectId)).some((e) => e.source === "founder_changed" && dayOf(e.at) === day);
}

/** Opens the approval for a class change. One request per project and UTC day: a second one (decided or not) is the daily limit. */
export async function requestClassChange(d: ClassChangeDeps, a: { projectId: string; to: BusinessClass }): Promise<ClassChangeResult> {
  const now = d.clock();
  if (await d.onboardingActive(a.projectId)) return { ok: false, error: "onboarding" };
  const from = await d.projects.businessClass(a.projectId);
  if (!from) return { ok: false, error: "no_class" };
  if (from === a.to) return { ok: false, error: "same_class" };
  if (await changedToday(d.projects, a.projectId, now)) return { ok: false, error: "daily_limit" };
  const r = await d.inbox.open({
    projectId: a.projectId, gate: "brief_change", runKind: CLASS_CHANGE_RUN_KIND, runId: `class-change:${dayOf(now)}`, now,
    detail: { kind: "class_change", from, to: a.to }, resume: { kind: "none", actions: ["approve", "decline"] },
  });
  return r.created ? { ok: true, itemId: r.id } : { ok: false, error: "daily_limit" };
}

/** What `decideItem` calls for an approved class change item: the day limit is checked again at decision time. */
export type ClassChangeHook = {
  allowed(projectId: string, now: Date): Promise<boolean>;
  apply(projectId: string, to: BusinessClass, now: Date): Promise<void>;
};
export function classChangeHook(d: Pick<ClassChangeDeps, "projects">): ClassChangeHook {
  return {
    allowed: async (p, now) => !(await changedToday(d.projects, p, now)),
    async apply(p, to, now) { if (!(await d.projects.setClass(p, to, now))) throw new Error("class change: no project"); },
  };
}

const Body = z.object({ class: z.enum(BUSINESS_CLASSES) }).strict();

/** POST /projects/class {class}: 202 {itemId} when the approval is open; 409 {error} with the refusal code; 400 bad body; 403; 503. */
export function createClassChangeRoutes(o: { deps: ClassChangeDeps; internalToken: string }) {
  return [registerApiRoute("/projects/class", { method: "POST", handler: async (c) => {
    const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), o.internalToken);
    if (!id) return c.json({ error: "Forbidden" }, 403);
    const body = Body.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    try {
      const r = await requestClassChange(o.deps, { projectId: id.projectId, to: body.data.class });
      return r.ok ? c.json({ itemId: r.itemId }, 202) : c.json({ error: r.error }, 409);
    } catch (e) { logFailure("projects.class.request", e); return c.json({ error: "Unavailable" }, 503); }
  } })];
}
