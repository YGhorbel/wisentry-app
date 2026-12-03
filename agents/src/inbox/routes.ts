import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import { Action, INBOX_ID, type InboxItem, type InboxStatus } from "./schema";
import { decideItem, type InboxDeps } from "./service";

const Decide = z.object({ action: Action }).strict();
const STATUS = new Set<InboxStatus>(["open", "approved", "declined", "expired", "cancelled"]);
/** `startExplore` is absent where the insight modes are off: /insights/explore is then not registered, while the inbox itself still is. */
export type InboxRouteDeps = { svc: InboxDeps; internalToken: string; startExplore?: (projectId: string) => Promise<{ started: boolean; status: string }> };

const view = (i: InboxItem) => ({ id: i.id, gate: i.gate, detail: i.detail, actions: i.resume.actions, status: i.status, runKind: i.runKind, runId: i.runId, createdAt: i.createdAt, expiresAt: i.expiresAt, ...(i.decidedAt ? { decidedAt: i.decidedAt } : {}) });

/** GET /inbox, POST /inbox/:id/decide, and POST /insights/explore (starts an explore run, which waits for its quote to be approved in the inbox). */
export function createInboxRoutes(deps: InboxRouteDeps) {
  const identity = (c: { req: { header(n: string): string | undefined } }) => resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
  const startExplore = deps.startExplore;
  return [
    registerApiRoute("/inbox", { method: "GET", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      const status = new URL(c.req.url).searchParams.get("status") ?? undefined;
      if (status && !STATUS.has(status as InboxStatus)) return c.json({ error: "Invalid request" }, 400);
      try { return c.json({ items: (await deps.svc.inbox.list(id.projectId, status as InboxStatus | undefined)).map(view) }); }
      catch (e) { logFailure("inbox.list", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
    registerApiRoute("/inbox/:id/decide", { method: "POST", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      const itemId = c.req.param("id");
      const body = Decide.safeParse(await c.req.json().catch(() => null));
      if (!INBOX_ID.test(itemId) || !body.success) return c.json({ error: "Invalid request" }, 400);
      try {
        const r = await decideItem(deps.svc, { projectId: id.projectId, userId: id.userId, id: itemId, action: body.data.action });
        if (r.ok) return c.json({ status: r.status });
        return r.error === "not_found" ? c.json({ error: "Not found" }, 404) : r.error === "not_open" ? c.json({ error: "Already decided" }, 409) : r.error === "refused" ? c.json({ error: "refused" }, 409) : r.error === "bad_action" ? c.json({ error: "Invalid request" }, 400) : c.json({ error: "Unavailable" }, 503);
      } catch (e) { logFailure("inbox.decide.route", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
    ...(startExplore ? [registerApiRoute("/insights/explore", { method: "POST", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      try { const r = await startExplore(id.projectId); return c.json(r, 202); }
      catch (e) { logFailure("inbox.explore", e); return c.json({ error: "Unavailable" }, 503); }
    } })] : []),
  ];
}
