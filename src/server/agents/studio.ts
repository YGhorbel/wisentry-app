import { z } from "zod";
import { InboxListSchema } from "@/lib/studio/inbox";
import { PluginRowSchema, ScheduleRowSchema } from "@/lib/studio/types";
import { clientIp, hashIp } from "@/server/waitlist/client-ip";
import type { AgentsClientConfig } from "./client";
import { createRateLimiter, type RateLimiter } from "./rate-limit";
import { requestSession } from "./request-session";

/**
 * Gateway for Studio's read-only lists (ST3b). Only GET /studio/schedules, GET /studio/plugins and GET /studio/inbox (UI6) pass.
 * Like the monitor gateway it checks the (development) session, rate-limits and sets identity itself;
 * the upstream body is validated against ST1's row schemas, so a stray field (key, path, env name) never reaches the browser.
 */
const ROUTES = {
  schedules: { path: "/studio/schedules", schema: z.object({ rows: z.array(ScheduleRowSchema) }) },
  plugins: { path: "/studio/plugins", schema: z.object({ rows: z.array(PluginRowSchema) }) },
  /** UI6: the approval inbox, read only. The decide and explore routes stay in the separate inbox gateway. */
  inbox: { path: "/inbox", schema: InboxListSchema },
} as const;
const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
export type StudioGatewayDeps = { env: Record<string, string | undefined>; config: AgentsClientConfig | null; fetchFn?: typeof fetch; limiter?: RateLimiter };
const defaultLimiter = createRateLimiter({ max: 60, windowMs: 10 * 60_000 });
const unavailable = () => json({ error: "Studio is not available. Try again." }, 502);

export async function handleStudio(request: Request, segs: string[], d: StudioGatewayDeps): Promise<Response> {
  const session = await requestSession(request, d.env);
  if (!session) return json({ error: "Not available" }, 404);
  const route = segs.length === 1 && request.method === "GET" && Object.hasOwn(ROUTES, segs[0]!) ? ROUTES[segs[0] as keyof typeof ROUTES] : null;
  if (!route) return json({ error: "Not found" }, 404);
  if (!d.config) return json({ error: "Agents server is not configured" }, 503);
  if (!(d.limiter ?? defaultLimiter).hit(`${session.userId}:${hashIp(clientIp(request.headers), "studio")}`)) return json({ error: "Too many requests. Wait a moment." }, 429);
  try {
    const res = await (d.fetchFn ?? fetch)(`${d.config.baseUrl}${route.path}`, {
      method: "GET", signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${d.config.token}`, "x-wisentry-user": session.userId, "x-wisentry-project": session.projectId },
    });
    if (!res.ok) { console.error("studio gateway: upstream", res.status); return unavailable(); }
    const parsed = route.schema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) { console.error("studio gateway: upstream body failed validation"); return unavailable(); }
    return json(parsed.data, 200);
  } catch (e) {
    console.error("studio gateway failed:", e instanceof Error ? e.name : "unknown");
    return unavailable();
  }
}
