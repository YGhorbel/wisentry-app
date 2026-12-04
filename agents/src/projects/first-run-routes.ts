import { registerApiRoute } from "@mastra/core/server";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import type { FirstRun } from "./first-run";

export type FirstRunRouteDeps = { firstRun: Pick<FirstRun, "status">; internalToken: string };

/**
 * GET /projects/first-run: the first run's status for the caller's project (not_started, running, done, failed) and its step codes.
 * A read: it needs no consent and starts nothing. The run itself starts when onboarding finalizes. Errors: no identity 403, store 503.
 */
export function createFirstRunRoutes(deps: FirstRunRouteDeps) {
  return [
    registerApiRoute("/projects/first-run", { method: "GET", handler: async (c) => {
      const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
      if (!id) return c.json({ error: "Forbidden" }, 403);
      try { return c.json(await deps.firstRun.status(id.projectId)); } catch (e) { logFailure("projects.firstRun.get", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
  ];
}
