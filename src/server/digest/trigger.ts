import type { AgentsClientConfig } from "../agents/client";
import { createRateLimiter, type RateLimiter } from "../agents/rate-limit";
import { requestSession } from "../agents/request-session";
import { unauthenticated } from "../auth/current-user";
import { isDevEnv } from "../auth/mode";
import { clientIp, hashIp } from "../waitlist/client-ip";
import { sendDigest, type DigestSendResult } from "./send";

/**
 * A8: the development-only "Send now" trigger, /api/digest/send. GET is a page with one button; POST sends the signed-in founder's digest
 * (the session rules of `requestSession`: magic-link cookie, our own Origin). There is no schedule yet. Outside development it does not exist.
 */
export type DigestTriggerDeps = { env: Record<string, string | undefined>; agents: AgentsClientConfig | null; fetchFn?: typeof fetch; limiter?: RateLimiter };
const defaultLimiter = createRateLimiter({ max: 5, windowMs: 10 * 60_000 });
const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const STATUS: Record<Exclude<DigestSendResult, { sent: true }>["reason"], number> = { not_configured: 503, empty: 200, opted_out: 200, no_account: 200, unavailable: 502, mail_failed: 502 };

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Send the digest (development)</title></head>
<body><h1>Digest (development only)</h1><p>Sends your digest now to your signed-in account email, through Mailpit.</p>
<form method="post" action="/api/digest/send"><button type="submit">Send now</button></form></body></html>`;

export async function handleDigestSend(request: Request, d: DigestTriggerDeps): Promise<Response> {
  if (!isDevEnv(d.env)) return json({ error: "Not found" }, 404);
  if (request.method === "GET") return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  if (request.method !== "POST") return json({ error: "Not found" }, 404);
  const session = await requestSession(request, d.env);
  if (!session) return unauthenticated(d.env);
  if (!(d.limiter ?? defaultLimiter).hit(`${session.userId}:${hashIp(clientIp(request.headers), "digest")}`)) return json({ error: "Too many requests. Wait a moment." }, 429);
  const r = await sendDigest(session, { env: d.env, agents: d.agents, fetchFn: d.fetchFn });
  return r.sent ? json({ sent: true }, 200) : json(r, STATUS[r.reason]);
}
