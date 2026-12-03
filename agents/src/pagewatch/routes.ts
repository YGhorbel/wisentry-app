import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import { presetSuggestions } from "./presets";
import { competitorReview, REVIEW_DAYS } from "./review";
import { addWatch, MAX_WATCHES_PER_PROJECT, type PageWatchDeps } from "./run";
import { WATCH_ID_RE, type PageWatch } from "./store";

const AddBody = z.object({ entityId: z.string().min(1).max(100), url: z.string().min(1).max(500) }).strict();
const ChangesQuery = z.object({ days: z.coerce.number().int().refine((d) => (REVIEW_DAYS as readonly number[]).includes(d)).default(14) }).strict();
const PresetsQuery = z.object({ entityId: z.string().min(1).max(100) }).strict();
const query = (c: { req: { url: string } }) => Object.fromEntries(new URL(c.req.url).searchParams);
export type PageWatchRouteDeps = { deps: PageWatchDeps; internalToken: string };

/** The list shows ids, status and times: never page text. The address is the user's own input and is returned to them only. */
const view = (w: PageWatch) => ({ id: w.id, entityId: w.entityId, url: w.url, status: w.status, ...(w.lastCheckedAt ? { lastCheckedAt: w.lastCheckedAt } : {}), ...(w.lastTruncated !== undefined ? { truncated: w.lastTruncated } : {}) });

/**
 * POST, GET and DELETE /page-watches, plus two reads for #177 item 3: GET /page-watches/changes (the competitor change review, one
 * drafted reply per change, never sent) and GET /page-watches/presets (suggested addresses only; POST stays the confirm step). The daily run is the `pageWatchRun` schedule (08:00 UTC, only where the monitor is on, because without it `page_change` events raise no alerts); a manual run is the script `npm run page-watch:run`. */
export function createPageWatchRoutes({ deps, internalToken }: PageWatchRouteDeps) {
  const identity = (c: { req: { header(n: string): string | undefined } }) => resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), internalToken);
  return [
    registerApiRoute("/page-watches/changes", { method: "GET", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      const q = ChangesQuery.safeParse(query(c));
      if (!q.success) return c.json({ error: "Invalid request" }, 400);
      try { return c.json({ days: q.data.days, changes: await competitorReview(deps, id.projectId, { now: deps.clock(), days: q.data.days }) }); }
      catch (e) { logFailure("pagewatch.changes", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
    registerApiRoute("/page-watches/presets", { method: "GET", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      const q = PresetsQuery.safeParse(query(c));
      if (!q.success) return c.json({ error: "Invalid request" }, 400);
      try {
        const entity = (await deps.entities(id.projectId)).find((e) => e.id === q.data.entityId);
        if (!entity || entity.kind !== "competitor" || entity.enabled === false) return c.json({ error: "Not found" }, 404);
        const watches = await deps.store.list(id.projectId);
        return c.json({
          entityId: entity.id, presets: presetSuggestions(entity),
          watched: watches.filter((w) => w.entityId === entity.id).map((w) => w.url), remaining: Math.max(0, MAX_WATCHES_PER_PROJECT - watches.length),
        });
      } catch (e) { logFailure("pagewatch.presets", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
    registerApiRoute("/page-watches", { method: "GET", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      try { return c.json({ watches: (await deps.store.list(id.projectId)).map(view) }); }
      catch (e) { logFailure("pagewatch.list", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
    registerApiRoute("/page-watches", { method: "POST", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      const body = AddBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return c.json({ error: "Invalid request" }, 400);
      try {
        const r = await addWatch(deps, id.projectId, body.data);
        if (r.ok) return c.json({ watch: view(r.watch) }, 201);
        return c.json({ error: r.error }, r.error === "duplicate" || r.error === "watch_cap" ? 409 : 422);
      } catch (e) { logFailure("pagewatch.add", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
    registerApiRoute("/page-watches/:id", { method: "DELETE", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      const watchId = c.req.param("id");
      if (!WATCH_ID_RE.test(watchId)) return c.json({ error: "Invalid request" }, 400);
      try { return (await deps.store.remove(id.projectId, watchId)) ? c.json({ removed: true }) : c.json({ error: "Not found" }, 404); }
      catch (e) { logFailure("pagewatch.remove", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
  ];
}
