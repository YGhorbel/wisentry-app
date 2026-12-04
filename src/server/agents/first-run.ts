import { FirstRunViewSchema } from "@/lib/first-run-view";
import { clientIp, hashIp } from "@/server/waitlist/client-ip";
import type { AgentsClientConfig } from "./client";
import { createRateLimiter, type RateLimiter } from "./rate-limit";
import { unauthenticated } from "../auth/current-user";
import { requestSession } from "./request-session";

/**
 * Gateway for the first run's status (A3): only GET /projects/first-run passes, which the onboarding panel polls after finalize.
 * Like the project site gateway it checks the session, rate-limits and sets identity itself. The upstream view is checked before it reaches
 * the browser, so only the status and fixed step codes pass. 404 passes through; anything else becomes a plain 502. Logs hold status codes only.
 */
export { FirstRunViewSchema, type FirstRunView } from "@/lib/first-run-view";

const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
export type FirstRunGatewayDeps = { env: Record<string, string | undefined>; config: AgentsClientConfig | null; fetchFn?: typeof fetch; limiter?: RateLimiter };
// The panel polls every few seconds while the run works: room for a long crawl without letting a loop hammer the agents server.
const defaultLimiter = createRateLimiter({ max: 240, windowMs: 10 * 60_000 });
const unavailable = () => json({ error: "First run status is not available. Try again." }, 502);

export async function handleFirstRun(request: Request, d: FirstRunGatewayDeps): Promise<Response> {
  const session = await requestSession(request, d.env);
  if (!session) return unauthenticated(d.env);
  if (request.method !== "GET") return json({ error: "Not found" }, 404);
  if (!d.config) return json({ error: "Agents server is not configured" }, 503);
  if (!(d.limiter ?? defaultLimiter).hit(`${session.userId}:${hashIp(clientIp(request.headers), "first-run")}`)) return json({ error: "Too many requests. Wait a moment." }, 429);
  try {
    const res = await (d.fetchFn ?? fetch)(`${d.config.baseUrl}/projects/first-run`, {
      method: "GET", signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${d.config.token}`, "x-wisentry-user": session.userId, "x-wisentry-project": session.projectId },
    });
    const payload = await res.json().catch(() => null);
    if (res.ok) {
      const view = FirstRunViewSchema.safeParse(payload);
      if (view.success) return json(view.data, 200);
      console.error("first run gateway: upstream body failed validation");
      return unavailable();
    }
    if (res.status === 404) return json({ error: "Not found" }, 404);
    console.error("first run gateway: upstream", res.status);
    return unavailable();
  } catch (e) {
    console.error("first run gateway failed:", e instanceof Error ? e.name : "unknown");
    return unavailable();
  }
}
