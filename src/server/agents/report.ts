import { z } from "zod";
import { clientIp, hashIp } from "@/server/waitlist/client-ip";
import type { AgentsClientConfig } from "./client";
import { createRateLimiter, type RateLimiter } from "./rate-limit";
import { unauthenticated } from "../auth/current-user";
import { requestSession } from "./request-session";

/**
 * Gateway for the Evidence Report (brick 7). Like the onboarding gateway it is the only door to the agents server: it checks the (development) session,
 * validates the path and body, rate-limits, and sets identity itself. Identity headers from the browser are never forwarded. Nothing here calls a model.
 * The mirror schemas below match the agents server on purpose; the agents server validates again.
 */
const REPORT_ID = /^rpt_[a-z0-9]{20}$/;
const RUN_ID = /^irun_[a-z0-9]{20}$/;
const SECTIONS = ["executive", "audience", "geography", "demand_objections", "experiments", "evidence"] as const;
export const StartBody = z.object({ insightRunIds: z.array(z.string().regex(RUN_ID)).min(1).max(6) }).strict();
export const FeedbackBody = z.object({ sectionId: z.enum(SECTIONS), value: z.enum(["up", "down"]), reason: z.enum(["wrong", "unclear", "not_useful", "missing"]).optional() }).strict();
const MAX_BODY_BYTES = 2 * 1024;
const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export type ReportGatewayDeps = { env: Record<string, string | undefined>; config: AgentsClientConfig | null; fetchFn?: typeof fetch; readLimiter?: RateLimiter; writeLimiter?: RateLimiter };
const defaultRead = createRateLimiter({ max: 240, windowMs: 10 * 60_000 });
const defaultWrite = createRateLimiter({ max: 20, windowMs: 10 * 60_000 });

async function readBody(request: Request): Promise<unknown | null> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return null;
  const raw = await request.text().catch(() => "");
  if (!raw || raw.length > MAX_BODY_BYTES) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

type Plan = { path: string; method: "GET" | "POST"; body?: unknown; stream?: boolean };
/** Only these shapes pass: POST /report, GET /report/:id[/evidence|/competitors|/events], POST /report/:id/feedback. */
async function plan(request: Request, segs: string[]): Promise<Plan | Response> {
  const [id, sub, extra] = segs;
  if (extra !== undefined || segs.length > 2) return json({ error: "Not found" }, 404);
  if (segs.length === 0) {
    if (request.method !== "POST") return json({ error: "Not found" }, 404);
    const b = StartBody.safeParse(await readBody(request));
    return b.success ? { path: "/reports", method: "POST", body: b.data } : json({ error: "Invalid request" }, 400);
  }
  if (!REPORT_ID.test(id)) return json({ error: "Not found" }, 404);
  if (request.method === "GET") {
    if (sub === undefined) return { path: `/reports/${id}`, method: "GET" };
    if (sub === "evidence" || sub === "competitors") return { path: `/reports/${id}/${sub}`, method: "GET" };
    if (sub === "events") return { path: `/reports/${id}/events`, method: "GET", stream: true };
    return json({ error: "Not found" }, 404);
  }
  if (request.method === "POST" && sub === "feedback") {
    const b = FeedbackBody.safeParse(await readBody(request));
    return b.success ? { path: `/reports/${id}/feedback`, method: "POST", body: b.data } : json({ error: "Invalid request" }, 400);
  }
  return json({ error: "Not found" }, 404);
}

export async function handleReport(request: Request, segs: string[], d: ReportGatewayDeps): Promise<Response> {
  const session = await requestSession(request, d.env);
  if (!session) return unauthenticated(d.env);
  const p = await plan(request, segs);
  if (p instanceof Response) return p;
  if (!d.config) return json({ error: "Agents server is not configured" }, 503);
  const limiter = p.method === "POST" ? (d.writeLimiter ?? defaultWrite) : (d.readLimiter ?? defaultRead);
  if (!limiter.hit(`${session.userId}:${hashIp(clientIp(request.headers), "report")}`)) return json({ error: "Too many requests. Wait a moment." }, 429);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), p.stream ? 11 * 60_000 : 30_000);
  request.signal?.addEventListener("abort", () => ctrl.abort());
  try {
    const res = await (d.fetchFn ?? fetch)(`${d.config.baseUrl}${p.path}`, {
      method: p.method, signal: ctrl.signal, body: p.body === undefined ? undefined : JSON.stringify(p.body),
      headers: { authorization: `Bearer ${d.config.token}`, "x-wisentry-user": session.userId, "x-wisentry-project": session.projectId, ...(p.body !== undefined ? { "content-type": "application/json" } : {}) },
    });
    if (!res.ok || !res.body) {
      clearTimeout(timer);
      // 403 consent_required and 409 monthly limit carry a fixed error code and a plain message built by the agents server (no user text): pass them on.
      if ((res.status === 403 || res.status === 409) && res.body) { const b = (await res.json().catch(() => null)) as { error?: unknown; message?: unknown; version?: unknown } | null; if (b && typeof b.error === "string") return json({ error: b.error, ...(typeof b.message === "string" ? { message: b.message } : {}), ...(typeof b.version === "string" ? { version: b.version } : {}) }, res.status); }
      if (res.status === 404 || res.status === 429 || res.status === 400) return json({ error: res.status === 404 ? "Not found" : res.status === 429 ? "Too many requests. Wait a moment." : "Invalid request" }, res.status);
      console.error("report gateway: upstream", res.status);
      return json({ error: "The report is not available. Try again." }, 502);
    }
    if (!p.stream) { clearTimeout(timer); return new Response(res.body, { status: res.status, headers: { "content-type": "application/json", "cache-control": "no-store" } }); }
    const reader = res.body.getReader();
    const stream = new ReadableStream<Uint8Array>({
      async pull(c) { const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined })); if (done) { clearTimeout(timer); c.close(); } else c.enqueue(value); },
      cancel() { clearTimeout(timer); void reader.cancel().catch(() => {}); },
    });
    return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" } });
  } catch (e) {
    clearTimeout(timer);
    console.error("report gateway failed:", e instanceof Error ? e.name : "unknown"); // names only
    return json({ error: "The report is not available. Try again." }, 502);
  }
}
