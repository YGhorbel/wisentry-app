import { z } from "zod";
import { clientIp, hashIp } from "@/server/waitlist/client-ip";
import type { AgentsClientConfig } from "./client";
import { createRateLimiter, type RateLimiter } from "./rate-limit";
import { unauthenticated } from "../auth/current-user";
import { requestSession } from "./request-session";

/**
 * Gateway for the project's site url and Search Console property (PS1-W). Only GET and PUT /projects/site pass.
 * Like the studio gateway it checks the (development) session, rate-limits and sets identity itself.
 * The PUT body is checked here with the same limits as the agents route; the upstream view is checked before it reaches the browser.
 * 400, 403 consent_required, 404 and the two 422 codes pass through; anything else becomes a plain 502. Logs hold no url or property.
 */
export const SiteBody = z.object({ siteUrl: z.string().max(2000).nullable().optional(), gscProperty: z.string().max(300).nullable().optional() }).strict()
  .refine((b) => b.siteUrl !== undefined || b.gscProperty !== undefined, "at least one key");
const View = z.object({ siteUrl: z.string().optional(), siteUrlSource: z.enum(["stored", "brief", "none"]), gscProperty: z.string().optional() }).strict();
const Err = z.object({ error: z.string(), version: z.string().optional() });
const MAX_BODY = 4096;
const UNPROCESSABLE = ["gsc_not_configured", "gsc_property_not_accessible"];
const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
export type ProjectSiteGatewayDeps = { env: Record<string, string | undefined>; config: AgentsClientConfig | null; fetchFn?: typeof fetch; limiter?: RateLimiter };
const defaultLimiter = createRateLimiter({ max: 60, windowMs: 10 * 60_000 });
const unavailable = () => json({ error: "Project site is not available. Try again." }, 502);

export async function handleProjectSite(request: Request, d: ProjectSiteGatewayDeps): Promise<Response> {
  const session = await requestSession(request, d.env);
  if (!session) return unauthenticated(d.env);
  const method = request.method;
  if (method !== "GET" && method !== "PUT") return json({ error: "Not found" }, 404);
  let body: string | undefined;
  if (method === "PUT") {
    const raw = await request.text().catch(() => "");
    const parsed = raw.length <= MAX_BODY ? SiteBody.safeParse((() => { try { return JSON.parse(raw); } catch { return null; } })()) : null;
    if (!parsed?.success) return json({ error: "invalid_request" }, 400);
    body = JSON.stringify(parsed.data);
  }
  if (!d.config) return json({ error: "Agents server is not configured" }, 503);
  if (!(d.limiter ?? defaultLimiter).hit(`${session.userId}:${hashIp(clientIp(request.headers), "project-site")}`)) return json({ error: "Too many requests. Wait a moment." }, 429);
  try {
    const res = await (d.fetchFn ?? fetch)(`${d.config.baseUrl}/projects/site`, {
      method, signal: AbortSignal.timeout(30_000), body,
      headers: { authorization: `Bearer ${d.config.token}`, "x-wisentry-user": session.userId, "x-wisentry-project": session.projectId, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    });
    const payload = await res.json().catch(() => null);
    if (res.ok) {
      const view = View.safeParse(payload);
      if (view.success) return json(view.data, 200);
      console.error("project site gateway: upstream body failed validation");
      return unavailable();
    }
    const err = Err.safeParse(payload);
    const code = err.success ? err.data.error : "";
    const pass = res.status === 400 ? code === "invalid_request"
      : res.status === 422 ? UNPROCESSABLE.includes(code)
      : res.status === 403 ? code === "consent_required"
      : res.status === 404;
    if (pass) return json(res.status === 404 ? { error: "Not found" } : { error: code, ...(res.status === 403 && err.success && err.data.version ? { version: err.data.version } : {}) }, res.status);
    console.error("project site gateway: upstream", res.status);
    return unavailable();
  } catch (e) {
    console.error("project site gateway failed:", e instanceof Error ? e.name : "unknown");
    return unavailable();
  }
}
