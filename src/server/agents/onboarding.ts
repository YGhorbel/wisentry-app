import { z } from "zod";
import { clientIp, hashIp } from "@/server/waitlist/client-ip";
import type { AgentsClientConfig } from "./client";
import { createRateLimiter, type RateLimiter } from "./rate-limit";
import { unauthenticated } from "../auth/current-user";
import { requestSession } from "./request-session";

/**
 * Gateway for the Onboarding Guide. It is the only door to the Mastra server: it checks the session, validates the body,
 * rate-limits, and then sets identity itself. Identity headers from the browser are never forwarded (headers are built here).
 * This mirrors the Mastra-side schema on purpose: the agents server validates again.
 */
const FIELDS = ["product", "oneLiner", "audience", "problem", "objective", "competitors", "targetCommunities", "keywords", "negativeKeywords", "languages", "countries"] as const;
const text = z.string().trim().min(1).max(500);
const list = z.array(z.string().trim().min(1).max(120)).max(30);
const Field = z.enum(FIELDS);
export const TURN_MAX_CHARS = 2000;
export const TurnBody = z.union([
  z.object({ message: z.string().trim().min(1).max(TURN_MAX_CHARS) }).strict(),
  z.object({ continue: z.literal(true) }).strict(),
  z.object({ edit: z.object({ field: Field, value: z.union([text, list]) }).strict() }).strict(),
  z.object({ action: z.enum(["confirm_site", "reject_site", "skip"]) }).strict(),
  // C4: the founder confirms the project's business class from the Guide's chips. The agents server stores it; the model never sets it.
  z.object({ action: z.literal("confirm_class"), class: z.enum(["b2c", "b2b", "b2b2c"]) }).strict(),
]);
export const EditBody = z.object({ edit: z.object({ field: Field, value: z.union([text, list]) }).strict() }).strict();

const MAX_BODY_BYTES = 8 * 1024;
/** The agents server's refusal when the founder has not accepted the terms. A fixed code and a version, no user text, so it can be passed on. */
const ConsentRequired = z.object({ error: z.literal("consent_required"), version: z.string().regex(/^[\w.-]{1,40}$/).optional().catch(undefined) });
const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export type OnboardingGatewayDeps = {
  env: Record<string, string | undefined>;
  config: AgentsClientConfig | null;
  fetchFn?: typeof fetch;
  /** Per founder and visitor address. Defaults: 30 turns and 120 reads per 10 minutes (the hard cap is 20 turns anyway). */
  turnLimiter?: RateLimiter;
  readLimiter?: RateLimiter;
  /** Whole-turn ceiling: a model that hangs cannot hold the connection open. */
  turnTimeoutMs?: number;
};
const defaultTurnLimiter = createRateLimiter({ max: 30, windowMs: 10 * 60_000 });
const defaultReadLimiter = createRateLimiter({ max: 120, windowMs: 10 * 60_000 });

async function readBody(request: Request): Promise<unknown | null> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return null;
  const raw = await request.text().catch(() => "");
  if (!raw || raw.length > MAX_BODY_BYTES) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

const sessionOf = (request: Request, env: OnboardingGatewayDeps["env"]) => requestSession(request, env);

/** Fresh headers only. Whatever the browser sent is dropped. */
const upstreamHeaders = (cfg: AgentsClientConfig, s: { userId: string; projectId: string }, json: boolean) => ({
  authorization: `Bearer ${cfg.token}`,
  "x-wisentry-user": s.userId,
  "x-wisentry-project": s.projectId,
  ...(json ? { "content-type": "application/json" } : {}),
});

/** The CloudFront address header is only trusted behind CloudFront; without it the key is the founder alone, so rotating it buys nothing. */
const limitKey = (request: Request, userId: string) => `${userId}:${hashIp(clientIp(request.headers), "onboarding")}`;

async function forward(path: string, method: "GET" | "POST", request: Request, d: OnboardingGatewayDeps, body: unknown, limiter: RateLimiter, timeoutMs: number): Promise<Response> {
  const session = await sessionOf(request, d.env);
  if (!session) return unauthenticated(d.env);
  if (!d.config) return json({ error: "Agents server is not configured" }, 503);
  if (!limiter.hit(limitKey(request, session.userId))) return json({ error: "Too many requests. Wait a moment." }, 429);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await (d.fetchFn ?? fetch)(`${d.config.baseUrl}${path}`, { method, headers: upstreamHeaders(d.config, session, body !== undefined), body: body === undefined ? undefined : JSON.stringify(body), signal: ctrl.signal });
    if (res.status === 409) return json({ error: "A turn is already running" }, 409);
    if (res.status === 403) {
      clearTimeout(timer);
      const c = ConsentRequired.safeParse(await res.json().catch(() => null));
      if (c.success) return json({ error: "consent_required", ...(c.data.version ? { version: c.data.version } : {}) }, 403);
    }
    if (!res.ok || !res.body) { console.error("onboarding gateway: upstream", res.status); return json({ error: "The Guide could not answer. Try again." }, 502); }
    // Stream the body through unchanged. Only content-type and the AI SDK stream marker are passed along.
    const headers = new Headers({ "cache-control": "no-store", "x-accel-buffering": "no" });
    for (const h of ["content-type", "x-vercel-ai-ui-message-stream"]) { const v = res.headers.get(h); if (v) headers.set(h, v); }
    const reader = res.body.getReader();
    const stream = new ReadableStream<Uint8Array>({
      async pull(c) { const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined })); if (done) { clearTimeout(timer); c.close(); } else c.enqueue(value); },
      cancel() { clearTimeout(timer); void reader.cancel().catch(() => {}); },
    });
    return new Response(stream, { status: 200, headers });
  } catch (e) {
    clearTimeout(timer);
    console.error("onboarding gateway failed:", e instanceof Error ? e.name : "unknown"); // names only, never message text
    return json({ error: "The Guide could not answer. Try again." }, 502);
  }
}

export async function handleTurn(request: Request, d: OnboardingGatewayDeps): Promise<Response> {
  if (!(await sessionOf(request, d.env))) return unauthenticated(d.env);
  const parsed = TurnBody.safeParse(await readBody(request));
  if (!parsed.success) return json({ error: "Invalid request" }, 400);
  return forward("/onboarding/turn", "POST", request, d, parsed.data, d.turnLimiter ?? defaultTurnLimiter, d.turnTimeoutMs ?? 120_000);
}

export async function handleState(request: Request, d: OnboardingGatewayDeps): Promise<Response> {
  return forward("/onboarding/state", "GET", request, d, undefined, d.readLimiter ?? defaultReadLimiter, 30_000);
}

export async function handleEdit(request: Request, d: OnboardingGatewayDeps): Promise<Response> {
  if (!(await sessionOf(request, d.env))) return unauthenticated(d.env);
  const parsed = EditBody.safeParse(await readBody(request));
  if (!parsed.success) return json({ error: "Invalid request" }, 400);
  return forward("/onboarding/edit", "POST", request, d, parsed.data, d.readLimiter ?? defaultReadLimiter, 30_000);
}
