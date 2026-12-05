import { z } from "zod";
import { FIRST_RUN_CLASS_REFUSALS, FirstRunClassBodySchema, FirstRunClassResultSchema, FirstRunViewSchema } from "@/lib/first-run-view";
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

/**
 * Gateway for the class confirm of the first-run panel (A3 x C4): only POST /projects/first-run/class passes. The body is checked here with
 * the agents route's schema before any upstream call. 200 and 202 pass after the result check; 409 passes with a known refusal code, 403 with
 * consent_required and the consent version (as the project site gateway passes it), 400 invalid_request and 404 as they are. Anything else becomes a plain 502. Logs hold status codes only.
 */
const CLASS_MAX_BODY = 512;
// A founder picks a class a few times at most: room for retries, not for a loop.
const classLimiter = createRateLimiter({ max: 20, windowMs: 10 * 60_000 });
const classUnavailable = () => json({ error: "Your choice could not be saved. Try again." }, 502);
const Err = z.object({ error: z.string().max(40), version: z.string().max(40).optional() });

export async function handleFirstRunClass(request: Request, d: FirstRunGatewayDeps): Promise<Response> {
  const session = await requestSession(request, d.env);
  if (!session) return unauthenticated(d.env);
  if (request.method !== "POST") return json({ error: "Not found" }, 404);
  const raw = await request.text().catch(() => "");
  const parsed = raw.length <= CLASS_MAX_BODY ? FirstRunClassBodySchema.safeParse((() => { try { return JSON.parse(raw); } catch { return null; } })()) : null;
  if (!parsed?.success) return json({ error: "invalid_request" }, 400);
  if (!d.config) return json({ error: "Agents server is not configured" }, 503);
  if (!(d.limiter ?? classLimiter).hit(`${session.userId}:${hashIp(clientIp(request.headers), "first-run-class")}`)) return json({ error: "Too many requests. Wait a moment." }, 429);
  try {
    const res = await (d.fetchFn ?? fetch)(`${d.config.baseUrl}/projects/first-run/class`, {
      method: "POST", signal: AbortSignal.timeout(30_000), body: JSON.stringify(parsed.data),
      headers: { authorization: `Bearer ${d.config.token}`, "x-wisentry-user": session.userId, "x-wisentry-project": session.projectId, "content-type": "application/json" },
    });
    const payload = await res.json().catch(() => null);
    if (res.status === 200 || res.status === 202) {
      const out = FirstRunClassResultSchema.safeParse(payload);
      if (out.success && (res.status === 202) === (out.data.outcome === "change_requested")) return json(out.data, res.status);
      console.error("first run class gateway: upstream body failed validation");
      return classUnavailable();
    }
    const err = Err.safeParse(payload);
    const code = err.success ? err.data.error : "";
    const pass = res.status === 409 ? (FIRST_RUN_CLASS_REFUSALS as readonly string[]).includes(code)
      : res.status === 403 ? code === "consent_required"
      : res.status === 400 ? code === "invalid_request"
      : res.status === 404;
    if (pass) return json(res.status === 404 ? { error: "Not found" } : { error: code, ...(res.status === 403 && err.success && err.data.version ? { version: err.data.version } : {}) }, res.status);
    console.error("first run class gateway: upstream", res.status);
    return classUnavailable();
  } catch (e) {
    console.error("first run class gateway failed:", e instanceof Error ? e.name : "unknown");
    return classUnavailable();
  }
}
