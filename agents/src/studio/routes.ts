import { registerApiRoute } from "@mastra/core/server";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import { readSpendUsage, type UsageDeps } from "../spend/usage";
import { listPlugins, listSchedules, type ScheduleReader } from "./lists";

export type StudioRouteDeps = {
  internalToken: string;
  /** Lazy, because the Mastra instance is built from these routes. */
  schedules: () => ScheduleReader;
  env: Record<string, string | undefined>;
  readFile: (path: string) => string;
  /** H22: the spend record and inbox for GET /studio/usage. Left out, the route is not registered. */
  usage?: UsageDeps;
};

/**
 * GET /studio/schedules and GET /studio/plugins (ST3), and GET /studio/usage (H22, with usage deps): read-only. Same gateway access as the other routes: the project comes from the trusted headers, never the request.
 * No create, edit, delete or run route exists here. Errors answer with no detail.
 */
export function createStudioRoutes(deps: StudioRouteDeps) {
  const identity = (c: { req: { header(n: string): string | undefined } }) => resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
  const usage = deps.usage;
  return [
    ...(usage ? [registerApiRoute("/studio/usage", { method: "GET", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      try { return c.json(await readSpendUsage(usage, id.projectId)); }
      catch (e) { logFailure("studio.usage", e); return c.json({ error: "Unavailable" }, 503); }
    } })] : []),
    registerApiRoute("/studio/schedules", { method: "GET", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      try { return c.json({ rows: await listSchedules(deps.schedules(), id.projectId) }); }
      catch (e) { logFailure("studio.schedules", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
    registerApiRoute("/studio/plugins", { method: "GET", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      try { return c.json({ rows: listPlugins(deps.env, deps.readFile) }); }
      catch (e) { logFailure("studio.plugins", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
  ];
}
