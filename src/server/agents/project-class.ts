import { z } from "zod";
import { BUSINESS_CLASSES, CLASS_CHANGE_REFUSALS, ClassChangeAccepted, ClassViewSchema, type ClassView } from "@/lib/studio/classes";
import { clientIp, hashIp } from "@/server/waitlist/client-ip";
import type { AgentsClientConfig } from "./client";
import { createRateLimiter, type RateLimiter } from "./rate-limit";
import { requestSession } from "./request-session";
import type { Session } from "./session";

/**
 * Gateway for the project's class (C5 of ADR #179). GET /projects/class returns the class view (widget ids, chips, audience noun) that
 * Studio narrows itself with; POST /projects/class {class} only opens the `brief_change` inbox item, it never changes the class. Like
 * the other gateways it checks the (development) session, rate-limits and sets identity itself, and checks both bodies with zod. The
 * agents side gates POST on consent. 400 invalid_request, 403 consent_required and the four 409 refusal codes pass through; anything
 * else becomes a plain 502. Logs hold status codes only.
 */
export const ClassBody = z.object({ class: z.enum(BUSINESS_CLASSES) }).strict();
const Err = z.object({ error: z.string(), version: z.string().max(100).optional() });
const MAX_BODY = 4096;
const REFUSALS: readonly string[] = CLASS_CHANGE_REFUSALS;
const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
export type ProjectClassGatewayDeps = { env: Record<string, string | undefined>; config: AgentsClientConfig | null; fetchFn?: typeof fetch; limiter?: RateLimiter };
const defaultLimiter = createRateLimiter({ max: 60, windowMs: 10 * 60_000 });
const unavailable = () => json({ error: "Project class is not available. Try again." }, 502);

export async function handleProjectClass(request: Request, d: ProjectClassGatewayDeps): Promise<Response> {
  const session = await requestSession(request, d.env);
  if (!session) return json({ error: "Not available" }, 404);
  const method = request.method;
  if (method !== "GET" && method !== "POST") return json({ error: "Not found" }, 404);
  let body: string | undefined;
  if (method === "POST") {
    const raw = await request.text().catch(() => "");
    const parsed = raw.length <= MAX_BODY ? ClassBody.safeParse((() => { try { return JSON.parse(raw); } catch { return null; } })()) : null;
    if (!parsed?.success) return json({ error: "invalid_request" }, 400);
    body = JSON.stringify(parsed.data);
  }
  if (!d.config) return json({ error: "Agents server is not configured" }, 503);
  if (!(d.limiter ?? defaultLimiter).hit(`${session.userId}:${hashIp(clientIp(request.headers), "project-class")}`)) return json({ error: "Too many requests. Wait a moment." }, 429);
  try {
    const res = await (d.fetchFn ?? fetch)(`${d.config.baseUrl}/projects/class`, {
      method, signal: AbortSignal.timeout(30_000), body,
      headers: { authorization: `Bearer ${d.config.token}`, "x-wisentry-user": session.userId, "x-wisentry-project": session.projectId, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    });
    const payload = await res.json().catch(() => null);
    const expected = method === "GET" ? 200 : 202;
    if (res.status === expected) {
      const ok = (method === "GET" ? ClassViewSchema : ClassChangeAccepted).safeParse(payload);
      if (ok.success) return json(ok.data, expected);
      console.error("project class gateway: upstream body failed validation");
      return unavailable();
    }
    const err = Err.safeParse(payload);
    const code = err.success ? err.data.error : "";
    const pass = res.status === 400 ? code === "invalid_request"
      : res.status === 403 ? code === "consent_required"
      : res.status === 409 ? method === "POST" && REFUSALS.includes(code)
      : false;
    if (pass) return json({ error: code, ...(res.status === 403 && err.success && err.data.version ? { version: err.data.version } : {}) }, res.status);
    console.error("project class gateway: upstream", res.status);
    return unavailable();
  } catch (e) {
    console.error("project class gateway failed:", e instanceof Error ? e.name : "unknown");
    return unavailable();
  }
}

const CLASS_VIEW_TIMEOUT_MS = 2_000;

/**
 * The class view for a server-side check (the ask route's not_in_class answer). Not behind the gateway limiter: the caller has its own.
 * null on no agents config, a non-200, a body that fails ClassViewSchema or a throw, so the caller keeps today's answer. Logs codes only.
 */
export async function readClassView(cfg: AgentsClientConfig | null, session: Session, fetchFn: typeof fetch = fetch): Promise<ClassView | null> {
  if (!cfg) return null;
  try {
    const res = await fetchFn(`${cfg.baseUrl}/projects/class`, {
      method: "GET", signal: AbortSignal.timeout(CLASS_VIEW_TIMEOUT_MS),
      headers: { authorization: `Bearer ${cfg.token}`, "x-wisentry-user": session.userId, "x-wisentry-project": session.projectId },
    });
    if (res.status !== 200) {
      console.warn("class view: upstream", res.status);
      return null;
    }
    const ok = ClassViewSchema.safeParse(await res.json().catch(() => null));
    if (ok.success) return ok.data;
    console.warn("class view: upstream body failed validation");
    return null;
  } catch (e) {
    console.warn("class view: failed", e instanceof Error ? e.name : "unknown");
    return null;
  }
}
