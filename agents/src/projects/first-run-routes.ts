import { registerApiRoute } from "@mastra/core/server";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import { FirstRunViewSchema, type FirstRun } from "./first-run";

export type FirstRunRouteDeps = { firstRun: Pick<FirstRun, "status">; internalToken: string };

/**
 * GET /projects/first-run: the first run's status for the caller's project (not_started, running, done, failed), its step codes and the
 * pack ref it started under. A read: it needs no consent and starts nothing. The run itself starts when onboarding finalizes. The view
 * is checked against FirstRunViewSchema before it leaves. Errors: no identity 403, store or a view that fails the check 503.
 */
export function createFirstRunRoutes(deps: FirstRunRouteDeps) {
  return [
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
}
