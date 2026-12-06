import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import type { BriefStore } from "../brief/service";
import type { InboxStore } from "../inbox/store";
import { BACKFILL_CLASS, BUSINESS_CLASSES, CLASS_PACKS, packRef, type BusinessClass, type ClassPack } from "../registry/classes";
import { dayOf } from "../spend/store";
import type { ProjectStore } from "./store";

/**
 * C4 of ADR #179: after onboarding, the founder may change the project's class at most once per UTC day, and only through the
 * `brief_change` inbox gate. A request opens one live item per project and UTC day (ids and enums only; a declined one frees the day); approving it calls `setClass`, which
 * logs `founder_changed`, and the decided item is the decision-log row. Data is kept, caps are not reset, and open runs finish under the
 * pack ref they started with (app.runs.pack_ref).
 */
export const CLASS_CHANGE_RUN_KIND = "class_change";
export type ClassChangeDeps = {
  projects: Pick<ProjectStore, "businessClass" | "setClass" | "classEvents" | "briefRerunFrom">;
  inbox: InboxStore;
  /** C5: the Brief version an approved change marks for a re-run (a flag only, no model call). */
  briefs: Pick<BriefStore, "latestVersion">;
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

/**
 * How many requests one project may open on one UTC day. Only an open or approved request uses up the day (C5 4c): a declined, cancelled
 * or expired one does not, so the founder can ask again. This cap only bounds how many declined items one day can pile up.
 */
export const MAX_CLASS_REQUESTS_PER_DAY = 5;
/** The inbox run id of the day's nth request: the first keeps the C4 id, later ones add the count. */
const requestRunId = (day: string, n: number) => (n === 1 ? `class-change:${day}` : `class-change:${day}:${n}`);
const COUNTS: ReadonlySet<string> = new Set(["open", "approved"]);

/**
 * Opens the approval for a class change. One live request per project and UTC day: while one is open, or once one was approved (or the
 * class changed today another way), a second one is the daily limit. It walks the day's run ids through the inbox's idempotent `open`, so
 * two requests at once land on the same id and only one is created.
 */
export async function requestClassChange(d: ClassChangeDeps, a: { projectId: string; to: BusinessClass }): Promise<ClassChangeResult> {
  const now = d.clock();
  if (await d.onboardingActive(a.projectId)) return { ok: false, error: "onboarding" };
  const from = await d.projects.businessClass(a.projectId);
  if (!from) return { ok: false, error: "no_class" };
  if (from === a.to) return { ok: false, error: "same_class" };
  if (await changedToday(d.projects, a.projectId, now)) return { ok: false, error: "daily_limit" };
  const day = dayOf(now);
  for (let n = 1; n <= MAX_CLASS_REQUESTS_PER_DAY; n++) {
    const r = await d.inbox.open({
      projectId: a.projectId, gate: "brief_change", runKind: CLASS_CHANGE_RUN_KIND, runId: requestRunId(day, n), now,
      detail: { kind: "class_change", from, to: a.to }, resume: { kind: "none", actions: ["approve", "decline"] },
    });
    if (r.created) return { ok: true, itemId: r.id };
    const prior = await d.inbox.get(a.projectId, r.id);
    if (!prior || COUNTS.has(prior.status)) return { ok: false, error: "daily_limit" };
  }
  return { ok: false, error: "daily_limit" };
}

/** What `decideItem` calls for an approved class change item: the day limit is checked again at decision time. */
export type ClassChangeHook = {
  allowed(projectId: string, now: Date): Promise<boolean>;
  apply(projectId: string, to: BusinessClass, now: Date): Promise<void>;
};
export function classChangeHook(d: Pick<ClassChangeDeps, "projects" | "briefs">): ClassChangeHook {
  return {
    allowed: async (p, now) => !(await changedToday(d.projects, p, now)),
    async apply(p, to, now) {
      // C5: the class and the Brief re-run mark land in one write, so an approval never changes one without the other.
      const briefRerunFrom = await d.briefs.latestVersion(p);
      if (!(await d.projects.setClass(p, to, now, { briefRerunFrom }))) throw new Error("class change: no project");
    },
  };
}

/** C5: true when an approved class change marked the Brief and no newer Brief version exists yet. A new Brief clears it, no write needed. */
export async function briefNeedsRerun(d: Pick<ClassChangeDeps, "projects" | "briefs">, projectId: string): Promise<boolean> {
  const from = await d.projects.briefRerunFrom(projectId);
  return from !== null && (await d.briefs.latestVersion(projectId)) <= from;
}

/**
 * C5: what Studio and Next show for the project's class, ids only (the label copy lives in Next). It reads the stored class and never
 * backfills, since a read must not write: a null class (onboarding, or a project not yet backfilled) gets the backfill class's view, which
 * is what its runs get, with `class` and `packRef` null. Next only narrows its view with this; the agents side enforces the pack.
 */
export type ClassView = {
  class: BusinessClass | null; packRef: string | null; audienceNoun: ClassPack["labels"]["audienceNoun"];
  widgets: string[]; chips: string[]; briefRerun: boolean;
};
export async function classView(d: Pick<ClassChangeDeps, "projects" | "briefs">, projectId: string,
  packs: Record<BusinessClass, ClassPack> = CLASS_PACKS): Promise<ClassView> {
  const cls = await d.projects.businessClass(projectId);
  const p = packs[cls ?? BACKFILL_CLASS];
  return {
    class: cls, packRef: cls ? packRef(cls, packs) : null, audienceNoun: p.labels.audienceNoun,
    widgets: [...p.widgets.show], chips: [...p.widgets.chips], briefRerun: await briefNeedsRerun(d, projectId),
  };
}

const Body = z.object({ class: z.enum(BUSINESS_CLASSES) }).strict();

/**
 * GET /projects/class: 200 {@link ClassView}; 403; 503. A read, so no consent gate.
 * POST /projects/class {class}: 202 {itemId} when the approval is open; 409 {error} with the refusal code; 400 bad body; 403; 503.
 */
export function createClassChangeRoutes(o: { deps: ClassChangeDeps; internalToken: string }) {
  return [registerApiRoute("/projects/class", { method: "GET", handler: async (c) => {
    const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), o.internalToken);
    if (!id) return c.json({ error: "Forbidden" }, 403);
    try { return c.json(await classView(o.deps, id.projectId), 200); }
    catch (e) { logFailure("projects.class.view", e); return c.json({ error: "Unavailable" }, 503); }
  } }), registerApiRoute("/projects/class", { method: "POST", handler: async (c) => {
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
