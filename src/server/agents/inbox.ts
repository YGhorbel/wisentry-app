import { z } from "zod";
import { InboxListSchema } from "@/lib/studio/inbox";
import { clientIp, hashIp } from "@/server/waitlist/client-ip";
import type { AgentsClientConfig } from "./client";
import { currentIdentity, type IdentityFn } from "./identity";
import { createRateLimiter, type RateLimiter } from "./rate-limit";
import { unauthenticated } from "../auth/current-user";

/**
 * Gateway for the approval inbox (brick 8d). Only these shapes pass: GET /inbox[?status=], POST /inbox/:id/decide {action}, POST /inbox/explore.
 * Like the report gateway it checks the (development) session, validates, rate-limits and sets identity itself. Who answers comes from
 * `identity` (default `currentIdentity`, the one function real sign-in swaps). A decision's body is checked, so only `{status}` reaches the browser.
 * The list is checked too (#177 item 4), so only the item fields the page reads pass. There is no bulk answer: one id per path, one action per body.
 */
const ITEM_ID = /^inb_[a-z0-9]{20}$/;
const STATUSES = ["open", "approved", "declined", "expired", "cancelled"] as const;
export const DecideBody = z.object({ action: z.enum(["approve", "decline", "raise_limit", "wait", "acknowledge", "dismiss"]) }).strict();
const Decision = z.object({ status: z.enum(["approved", "declined"]) });
const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
export type InboxGatewayDeps = { env: Record<string, string | undefined>; config: AgentsClientConfig | null; fetchFn?: typeof fetch; limiter?: RateLimiter; identity?: IdentityFn };
const defaultLimiter = createRateLimiter({ max: 60, windowMs: 10 * 60_000 });

export async function handleInbox(request: Request, segs: string[], d: InboxGatewayDeps): Promise<Response> {
  const session = await (d.identity ?? currentIdentity)(request, d.env).catch(() => null);
  if (!session) return unauthenticated(d.env);
  let path: string, method: "GET" | "POST", body: unknown;
  if (segs.length === 0 && request.method === "GET") {
    const status = new URL(request.url).searchParams.get("status");
    if (status !== null && !(STATUSES as readonly string[]).includes(status)) return json({ error: "Invalid request" }, 400);
    path = status ? `/inbox?status=${status}` : "/inbox"; method = "GET";
  } else if (segs.length === 1 && segs[0] === "explore" && request.method === "POST") {
    path = "/insights/explore"; method = "POST";
  } else if (segs.length === 2 && segs[1] === "decide" && request.method === "POST" && ITEM_ID.test(segs[0]!)) {
    const raw = await request.text().catch(() => "");
    const parsed = raw.length <= 256 ? DecideBody.safeParse((() => { try { return JSON.parse(raw); } catch { return null; } })()) : null;
    if (!parsed?.success) return json({ error: "Invalid request" }, 400);
    path = `/inbox/${segs[0]}/decide`; method = "POST"; body = parsed.data;
  } else return json({ error: "Not found" }, 404);
  if (!d.config) return json({ error: "Agents server is not configured" }, 503);
  if (!(d.limiter ?? defaultLimiter).hit(`${session.userId}:${hashIp(clientIp(request.headers), "inbox")}`)) return json({ error: "Too many requests. Wait a moment." }, 429);
  try {
    const res = await (d.fetchFn ?? fetch)(`${d.config.baseUrl}${path}`, {
      method, signal: AbortSignal.timeout(30_000), body: body === undefined ? undefined : JSON.stringify(body),
      headers: { authorization: `Bearer ${d.config.token}`, "x-wisentry-user": session.userId, "x-wisentry-project": session.projectId, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    });
    if ([400, 403, 404, 409].includes(res.status)) {
      const b = (await res.json().catch(() => null)) as { error?: unknown; message?: unknown; version?: unknown } | null;
      return json({ error: typeof b?.error === "string" ? b.error : "Invalid request", ...(typeof b?.message === "string" ? { message: b.message } : {}), ...(typeof b?.version === "string" ? { version: b.version } : {}) }, res.status);
    }
    if (!res.ok) { console.error("inbox gateway: upstream", res.status); return json({ error: "The inbox is not available. Try again." }, 502); }
    if (path.endsWith("/decide")) {
      const decision = Decision.safeParse(await res.json().catch(() => null));
      if (!decision.success) { console.error("inbox gateway: decision body failed validation"); return json({ error: "The inbox is not available. Try again." }, 502); }
      return json({ status: decision.data.status }, 200);
    }
    if (method === "GET") {
      const list = InboxListSchema.safeParse(await res.json().catch(() => null));
      if (!list.success) { console.error("inbox gateway: list body failed validation"); return json({ error: "The inbox is not available. Try again." }, 502); }
      return json(list.data, 200);
    }
    return json(await res.json().catch(() => ({})), res.status);
  } catch (e) {
    console.error("inbox gateway failed:", e instanceof Error ? e.name : "unknown");
    return json({ error: "The inbox is not available. Try again." }, 502);
  }
}
