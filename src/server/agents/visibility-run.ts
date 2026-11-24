import { QuoteFingerprintSchema, RunNowAnswerSchema, RunNowRefusalSchema, type RunNowQuote } from "@/lib/studio/run-now";
import { clientIp, hashIp } from "@/server/waitlist/client-ip";
import type { AgentsClientConfig } from "./client";
import { currentIdentity, type IdentityFn } from "./identity";
import { createRateLimiter, type RateLimiter } from "./rate-limit";

/**
 * Gateway for "Run now" on /studio/runs (A7): only POST /api/visibility/run, with no query (the quote) or `?confirm=1&quote=<fingerprint>`
 * (start the run the browser was quoted).
 * Development only: any other DEPLOY_ENV answers 404 before the session is read. No session is 401. The agents route plans the run; its
 * quote passes only when it is a dev run on the stub engines (runType `dev`, every target `stub`), else the gateway answers 409 `not_dev`,
 * so this button can never start a paid engine call. A confirm asks for a fresh quote first: it answers 409 `quote_changed` when that quote's
 * fingerprint is not the one the browser confirmed, and otherwise sends the confirm bound to it, so the agents route also refuses
 * (`quote_changed`, nothing started) if the plan moves between the two calls.
 * Refusals (monthly cap, over quote, paused and the rest) pass as 409 with the quote. Bodies are checked, so no prompt or answer text reaches
 * the browser. Logs hold status codes only.
 */
const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
export type VisibilityRunGatewayDeps = { env: Record<string, string | undefined>; config: AgentsClientConfig | null; fetchFn?: typeof fetch; limiter?: RateLimiter; identity?: IdentityFn };
// The agents route allows 5 calls a minute per project and a confirm costs two: room for a few runs, not a loop.
const defaultLimiter = createRateLimiter({ max: 20, windowMs: 10 * 60_000 });
const unavailable = () => json({ error: "Run now is not available. Try again." }, 502);
const isDevStub = (q: RunNowQuote) => q.runType === "dev" && q.targets.every((t) => t === "stub");

type Upstream = { kind: "answer"; started: boolean; quote: RunNowQuote; status: number } | { kind: "final"; response: Response };

/** `confirm` is the fingerprint of the quote to start, or null for a quote only. */
async function callUpstream(d: VisibilityRunGatewayDeps & { config: AgentsClientConfig }, ids: { userId: string; projectId: string }, confirm: string | null): Promise<Upstream> {
  const res = await (d.fetchFn ?? fetch)(`${d.config.baseUrl}/visibility/run${confirm ? `?confirm=1&quote=${confirm}` : ""}`, {
    method: "POST", signal: AbortSignal.timeout(30_000),
    headers: { authorization: `Bearer ${d.config.token}`, "x-wisentry-user": ids.userId, "x-wisentry-project": ids.projectId },
  });
  const payload = await res.json().catch(() => null);
  if (res.status === 200 || res.status === 202) {
    const answer = RunNowAnswerSchema.safeParse(payload);
    if (answer.success && answer.data.started === (res.status === 202) && (!confirm || answer.data.quote.fingerprint === confirm)) {
      if (!isDevStub(answer.data.quote)) return { kind: "final", response: json({ error: "not_dev", quote: answer.data.quote }, 409) };
      return { kind: "answer", ...answer.data, status: res.status };
    }
    console.error("visibility run gateway: upstream body failed validation");
    return { kind: "final", response: unavailable() };
  }
  if (res.status === 409) {
    const refusal = RunNowRefusalSchema.safeParse(payload);
    if (refusal.success) return { kind: "final", response: json(refusal.data, 409) };
  }
  if (res.status === 429) return { kind: "final", response: json({ error: "Too many requests. Wait a moment." }, 429) };
  console.error("visibility run gateway: upstream", res.status);
  return { kind: "final", response: unavailable() };
}

export async function handleVisibilityRun(request: Request, d: VisibilityRunGatewayDeps): Promise<Response> {
  if (d.env.DEPLOY_ENV !== "development") return json({ error: "Not found" }, 404);
  if (request.method !== "POST") return json({ error: "Not found" }, 404);
  const session = await (d.identity ?? currentIdentity)(request, d.env).catch(() => null);
  if (!session) return json({ error: "Sign in required" }, 401);
  const params = new URL(request.url).searchParams;
  const keys = [...params.keys()];
  const bound = QuoteFingerprintSchema.safeParse(params.get("quote"));
  const confirm = keys.length === 2 && params.get("confirm") === "1" && bound.success ? bound.data : null;
  if (keys.length > 0 && !confirm) return json({ error: "invalid_request" }, 400);
  if (!d.config) return json({ error: "Agents server is not configured" }, 503);
  if (!(d.limiter ?? defaultLimiter).hit(`${session.userId}:${hashIp(clientIp(request.headers), "visibility-run")}`)) return json({ error: "Too many requests. Wait a moment." }, 429);
  const deps = { ...d, config: d.config };
  try {
    const quoted = await callUpstream(deps, session, null);
    if (quoted.kind === "final") return quoted.response;
    if (!confirm) return json({ started: false, quote: quoted.quote }, 200);
    if (quoted.quote.fingerprint !== confirm) return json({ error: "quote_changed", quote: quoted.quote }, 409);
    const started = await callUpstream(deps, session, confirm);
    if (started.kind === "final") return started.response;
    return json({ started: started.started, quote: started.quote }, started.status);
  } catch (e) {
    console.error("visibility run gateway failed:", e instanceof Error ? e.name : "unknown");
    return unavailable();
  }
}
