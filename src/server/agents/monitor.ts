import { clientIp, hashIp } from "@/server/waitlist/client-ip";
import type { AgentsClientConfig } from "./client";
import { createRateLimiter, type RateLimiter } from "./rate-limit";
import { unauthenticated } from "../auth/current-user";
import { requestSession } from "./request-session";

/**
 * Gateway for the monitor (step J). Only these shapes pass: GET /monitor/themes, GET /monitor/alerts[?status=&limit=],
 * GET /monitor/mentions[?limit=] (the Listener's newest posts, A6), POST /monitor/run (a manual run).
 * Like the inbox gateway it checks the (development) session, validates, rate-limits and sets identity itself.
 */
const STATUSES = ["routed", "counted", "suppressed"] as const;
const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
export type MonitorGatewayDeps = { env: Record<string, string | undefined>; config: AgentsClientConfig | null; fetchFn?: typeof fetch; limiter?: RateLimiter };
const defaultLimiter = createRateLimiter({ max: 60, windowMs: 10 * 60_000 });

export async function handleMonitor(request: Request, segs: string[], d: MonitorGatewayDeps): Promise<Response> {
  const session = await requestSession(request, d.env);
  if (!session) return unauthenticated(d.env);
  let path: string, method: "GET" | "POST";
  if (segs.length === 1 && segs[0] === "themes" && request.method === "GET") { path = "/monitor/themes"; method = "GET"; }
  else if (segs.length === 1 && segs[0] === "alerts" && request.method === "GET") {
    const q = new URL(request.url).searchParams;
    const status = q.get("status"), limit = q.get("limit");
    if (status !== null && !(STATUSES as readonly string[]).includes(status)) return json({ error: "Invalid request" }, 400);
    if (limit !== null && !/^\d{1,3}$/.test(limit)) return json({ error: "Invalid request" }, 400);
    const qs = [status ? `status=${status}` : "", limit ? `limit=${limit}` : ""].filter(Boolean).join("&");
    path = `/monitor/alerts${qs ? `?${qs}` : ""}`; method = "GET";
  } else if (segs.length === 1 && segs[0] === "mentions" && request.method === "GET") {
    const limit = new URL(request.url).searchParams.get("limit");
    if (limit !== null && !/^\d{1,3}$/.test(limit)) return json({ error: "Invalid request" }, 400);
    path = `/monitor/mentions${limit ? `?limit=${limit}` : ""}`; method = "GET";
  } else if (segs.length === 1 && segs[0] === "run" && request.method === "POST") { path = "/monitor/run"; method = "POST"; }
  else return json({ error: "Not found" }, 404);
  if (!d.config) return json({ error: "Agents server is not configured" }, 503);
  if (!(d.limiter ?? defaultLimiter).hit(`${session.userId}:${hashIp(clientIp(request.headers), "monitor")}`)) return json({ error: "Too many requests. Wait a moment." }, 429);
  try {
    const res = await (d.fetchFn ?? fetch)(`${d.config.baseUrl}${path}`, {
      method, signal: AbortSignal.timeout(60_000),
      headers: { authorization: `Bearer ${d.config.token}`, "x-wisentry-user": session.userId, "x-wisentry-project": session.projectId },
    });
    if ([400, 403, 404, 409].includes(res.status)) {
      const b = (await res.json().catch(() => null)) as { error?: unknown; message?: unknown; version?: unknown } | null;
      return json({ error: typeof b?.error === "string" ? b.error : "Invalid request", ...(typeof b?.message === "string" ? { message: b.message } : {}), ...(typeof b?.version === "string" ? { version: b.version } : {}) }, res.status);
    }
    if (!res.ok) { console.error("monitor gateway: upstream", res.status); return json({ error: "Monitoring is not available. Try again." }, 502); }
    return json(await res.json().catch(() => ({})), res.status);
  } catch (e) {
    console.error("monitor gateway failed:", e instanceof Error ? e.name : "unknown");
    return json({ error: "Monitoring is not available. Try again." }, 502);
  }
}
