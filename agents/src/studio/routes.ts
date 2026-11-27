import { registerApiRoute } from "@mastra/core/server";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import { readSpendUsage, type UsageDeps } from "../spend/usage";
import { listPlugins, listSchedules, type ScheduleReader } from "./lists";
import { MemoryQuery, readMemory, type MemoryDeps } from "./memory";
import { readRunDetail, readRunList, RUN_ID, SinceCursor, type RunsDeps } from "./runs";

export type StudioRouteDeps = {
  internalToken: string;
  /** Lazy, because the Mastra instance is built from these routes. */
  schedules: () => ScheduleReader;
  env: Record<string, string | undefined>;
  readFile: (path: string) => string;
  /** H22: the spend record and inbox for GET /studio/usage. Left out, the route is not registered. */
  usage?: UsageDeps;
  /** H4: the run store, spend record and inbox for GET /studio/runs and /studio/runs/:runId. Registered only with these deps and DEPLOY_ENV=development. */
  runs?: RunsDeps;
  /** H12: the decision-log store for GET /studio/memory. Registered with these deps; answers 403 unless DEPLOY_ENV=development. */
  memory?: MemoryDeps;
};

/**
 * GET /studio/schedules and GET /studio/plugins (ST3), and GET /studio/usage (H22, with usage deps): read-only. Same gateway access as the other routes: the project comes from the trusted headers, never the request.
 * GET /studio/runs?since and GET /studio/runs/:runId (H4, ADR #158 D1): dev only, with runs deps. A bad cursor or run id answers 400, another
 * project's run 404. No create, edit, delete or run route exists here. Errors answer with no detail.
 * GET /studio/memory (H12, ADR #158 D5 step 1): the last 50 decisions, with memory deps; 403 outside dev, 400 for any query parameter.
 */
export function createStudioRoutes(deps: StudioRouteDeps) {
  const identity = (c: { req: { header(n: string): string | undefined } }) => resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
  const usage = deps.usage;
  const runs = deps.runs && deps.env.DEPLOY_ENV === "development" ? deps.runs : undefined;
  const memory = deps.memory;
  return [
    ...(memory ? [registerApiRoute("/studio/memory", { method: "GET", handler: async (c) => {
      if (deps.env.DEPLOY_ENV !== "development") return c.json({ error: "Forbidden" }, 403);
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      if (!MemoryQuery.safeParse(Object.fromEntries(new URL(c.req.url).searchParams)).success) return c.json({ error: "Invalid request" }, 400);
      try { return c.json(await readMemory(memory, id.projectId)); }
      catch (e) { logFailure("studio.memory", e); return c.json({ error: "Unavailable" }, 503); }
    } })] : []),
    ...(runs ? [
      registerApiRoute("/studio/runs", { method: "GET", handler: async (c) => {
        const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
        const raw = new URL(c.req.url).searchParams.get("since");
        const since = raw === null ? undefined : SinceCursor.safeParse(raw);
        if (since && !since.success) return c.json({ error: "Invalid request" }, 400);
        try { return c.json(await readRunList(runs, id.projectId, since ? { since: new Date(since.data) } : {})); }
        catch (e) { logFailure("studio.runs", e); return c.json({ error: "Unavailable" }, 503); }
      } }),
      registerApiRoute("/studio/runs/:runId", { method: "GET", handler: async (c) => {
        const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
        const runId = c.req.param("runId");
        if (!runId || !RUN_ID.test(runId)) return c.json({ error: "Invalid request" }, 400);
        try { const d = await readRunDetail(runs, id.projectId, runId); return d ? c.json(d) : c.json({ error: "Not found" }, 404); }
        catch (e) { logFailure("studio.runs.detail", e); return c.json({ error: "Unavailable" }, 503); }
      } }),
    ] : []),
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
