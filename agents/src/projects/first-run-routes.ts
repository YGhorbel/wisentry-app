import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import { BUSINESS_CLASSES } from "../registry/classes";
import { FirstRunViewSchema, type FirstRun } from "./first-run";
import type { FirstRunClassConfirm } from "./first-run-class";

export type FirstRunRouteDeps = {
  firstRun: Pick<FirstRun, "status">; internalToken: string;
  /** A3 x C4: the class confirm of the first-run panel. Without it POST /projects/first-run/class is not mounted. */
  confirmClass?: FirstRunClassConfirm;
};

// {class} confirms a pick; {retry: true} starts a run whose class is already saved (class_set), keeping the stored class.
const ClassBody = z.union([z.object({ class: z.enum(BUSINESS_CLASSES) }).strict(), z.object({ retry: z.literal(true) }).strict()]);
/** What a confirm that reached the run returns: the kick's outcome and the view the panel shows next. */
export const FirstRunClassOkSchema = z.object({ outcome: z.enum(["started", "already", "no_class"]), view: FirstRunViewSchema }).strict();

/**
 * GET /projects/first-run: the first run's status for the caller's project (not_started, running, done, failed), its step codes and the
 * pack ref it started under. A read: it needs no consent and starts nothing. The run itself starts when onboarding finalizes. The view
 * is checked against FirstRunViewSchema before it leaves. Errors: no identity 403, store or a view that fails the check 503.
 * POST /projects/first-run/class {class}: after onboarding, confirms the class and starts a first run that stopped on no_class (a
 * run-starting route, so the access middleware asks for consent). {retry: true} instead of a class retries a run whose class is saved
 * (class_set) under the stored class and writes none. 200 {outcome, view}; 202 {outcome: "change_requested"} when a different
 * stored class needs the inbox approval; 409 {error} with the refusal code; 400 bad body; 403; 503.
 */
export function createFirstRunRoutes(deps: FirstRunRouteDeps) {
  const routes = [
    registerApiRoute("/projects/first-run", { method: "GET", handler: async (c) => {
      const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
      if (!id) return c.json({ error: "Forbidden" }, 403);
      try {
        const view = FirstRunViewSchema.safeParse(await deps.firstRun.status(id.projectId));
        if (view.success) return c.json(view.data);
        logFailure("projects.firstRun.view", new Error("first run view failed validation"));
        return c.json({ error: "Unavailable" }, 503);
      } catch (e) { logFailure("projects.firstRun.get", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
  ];
  const confirm = deps.confirmClass;
  if (!confirm) return routes;
  routes.push(registerApiRoute("/projects/first-run/class", { method: "POST", handler: async (c) => {
    const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
    if (!id) return c.json({ error: "Forbidden" }, 403);
    const body = ClassBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    try {
      const r = await confirm(id.projectId, "class" in body.data ? body.data.class : undefined);
      if (!r.ok) return c.json({ error: r.error }, 409);
      if (r.outcome === "change_requested") return c.json({ outcome: r.outcome }, 202);
      const out = FirstRunClassOkSchema.safeParse({ outcome: r.outcome, view: r.view });
      if (out.success) return c.json(out.data);
      logFailure("projects.firstRun.classView", new Error("first run view failed validation"));
      return c.json({ error: "Unavailable" }, 503);
    } catch (e) { logFailure("projects.firstRun.class", e); return c.json({ error: "Unavailable" }, 503); }
  } }));
  return routes;
}
