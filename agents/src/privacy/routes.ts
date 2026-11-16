import { registerApiRoute } from "@mastra/core/server";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";

type Pool = import("pg").Pool;
export type PrivacyRouteDeps = { pool: Pool; internalToken: string; remove: (projectId: string) => Promise<{ receiptId: number; counts: Record<string, number> }>; exportData: (projectId: string, userId: string) => Promise<unknown> };

/**
 * Data requests, owner only (the access middleware has already checked that the caller owns the project).
 * DELETE /projects/data needs {"confirm": "<project id>"} in the body, so a stray call cannot delete anything. GET /projects/data/export returns one JSON file.
 */
export function createPrivacyRoutes(deps: PrivacyRouteDeps) {
  const identity = (c: { req: { header(n: string): string | undefined } }) => resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
  return [
    registerApiRoute("/projects/data", { method: "DELETE", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      const body = (await c.req.json().catch(() => null)) as { confirm?: unknown } | null;
      if (body?.confirm !== id.projectId) return c.json({ error: "Invalid request" }, 400);
      try { const r = await deps.remove(id.projectId); return c.json({ deleted: true, receiptId: r.receiptId, counts: r.counts }); }
      catch (e) {
        if (e instanceof Error && e.name === "RunInProgress") return c.json({ error: "run_in_progress", message: "A run is still working for this project. Try again when it has finished." }, 409);
        logFailure("privacy.delete", e); return c.json({ error: "Unavailable" }, 503);
      }
    } }),
    registerApiRoute("/projects/data/export", { method: "GET", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      try { return c.json(await deps.exportData(id.projectId, id.userId)); }
      catch (e) { logFailure("privacy.export", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
  ];
}
