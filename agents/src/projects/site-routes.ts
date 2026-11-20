import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import { GscNotConfiguredError, GscPropertyNotAccessibleError, GscUpstreamError, ProjectNotFoundError, type ProjectSiteService } from "./site";

/** Same limits as the service's own checks; the service stays the validator of record. */
const Body = z.object({ siteUrl: z.string().max(2000).nullable().optional(), gscProperty: z.string().max(300).nullable().optional() }).strict()
  .refine((b) => b.siteUrl !== undefined || b.gscProperty !== undefined, "at least one key");

export type ProjectSiteRouteDeps = { service: ProjectSiteService; internalToken: string };

/**
 * GET /projects/site: the project's site url (stored, else the latest Brief's) and Search Console property. Read-only.
 * PUT /projects/site {siteUrl?, gscProperty?}: null clears, a missing key leaves the value. A property is stored only when the service account can see it.
 * Errors: bad body 400, Search Console not set up or property not visible 422, unknown project 404, Google failed 502, other 503. Logs hold no url or property.
 */
export function createProjectSiteRoutes(deps: ProjectSiteRouteDeps) {
  const identity = (c: { req: { header(n: string): string | undefined } }) => resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
  return [
    registerApiRoute("/projects/site", { method: "GET", handler: async (c) => {
      const id = identity(c);
      if (!id) return c.json({ error: "Forbidden" }, 403);
      try { return c.json(await deps.service.view(id.projectId)); } catch (e) { logFailure("projects.site.get", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
    registerApiRoute("/projects/site", { method: "PUT", handler: async (c) => {
      const id = identity(c);
      if (!id) return c.json({ error: "Forbidden" }, 403);
      const body = Body.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return c.json({ error: "invalid_request" }, 400);
      try {
        if (body.data.siteUrl !== undefined) await deps.service.setSiteUrl(id.projectId, body.data.siteUrl);
        if (body.data.gscProperty !== undefined) await deps.service.setGscProperty(id.projectId, body.data.gscProperty);
        return c.json(await deps.service.view(id.projectId));
      } catch (e) {
        if (e instanceof z.ZodError) return c.json({ error: "invalid_request" }, 400);
        if (e instanceof GscNotConfiguredError || e instanceof GscPropertyNotAccessibleError) return c.json({ error: e.code }, 422);
        if (e instanceof ProjectNotFoundError) return c.json({ error: "Not found" }, 404);
        if (e instanceof GscUpstreamError) { logFailure("projects.site.put", e); return c.json({ error: "upstream_error" }, 502); }
        logFailure("projects.site.put", e);
        return c.json({ error: "Unavailable" }, 503);
      }
    } }),
  ];
}
