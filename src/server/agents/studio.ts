import { z } from "zod";
import { ClaimsCheckSchema } from "@/lib/studio/claims";
import { GapListSchema } from "@/lib/studio/gaps";
import { InboxListSchema } from "@/lib/studio/inbox";
import { DecisionLogSchema } from "@/lib/studio/settings";
import { SinceCursor, UpstreamRunDetailSchema, UpstreamRunListSchema, isRunId, toRunDetail, toRunList } from "@/lib/studio/runs";
import { SpendUsageSchema } from "@/lib/studio/usage";
import { PluginRowSchema, ScheduleRowSchema } from "@/lib/studio/types";
import { clientIp, hashIp } from "@/server/waitlist/client-ip";
import type { AgentsClientConfig } from "./client";
import { createRateLimiter, type RateLimiter } from "./rate-limit";
import { unauthenticated } from "../auth/current-user";
import { requestSession } from "./request-session";

/** Upstream GET /page-watches body. Strict, so an unknown field is rejected; only the count leaves the gateway (UI10-L). */
const PageWatchesBody = z.strictObject({
  watches: z.array(z.strictObject({
    id: z.string(), entityId: z.string(), url: z.string(), status: z.string(),
    lastCheckedAt: z.string().optional(), truncated: z.boolean().optional(),
  })),
});

/**
 * Gateway for Studio's read-only lists (ST3b). Only GET /studio/schedules, GET /studio/plugins, GET /studio/inbox (UI6), GET /studio/usage (spend, H22), GET /visibility/claims (#177),
 * GET /visibility/gap-list (#177 item 5),
 * GET /page-watches (count only, UI10-L), GET /studio/runs[/:runId] (H5) and GET /studio/memory (decision log, H13) pass.
 * Like the monitor gateway it checks the (development) session, rate-limits and sets identity itself;
 * the upstream body is validated against ST1's row schemas, so a stray field (key, path, env name) never reaches the browser.
 */
const ROUTES = {
  schedules: { path: "/studio/schedules", schema: z.object({ rows: z.array(ScheduleRowSchema) }) },
  plugins: { path: "/studio/plugins", schema: z.object({ rows: z.array(PluginRowSchema) }) },
  /** UI6: the approval inbox, read only. The decide and explore routes stay in the separate inbox gateway. */
  inbox: { path: "/inbox", schema: InboxListSchema },
  /** H22: today's spend and caps for Settings > Usage. Strict, so only numbers, the UTC day and the cap item id pass. */
  usage: { path: "/studio/usage", schema: SpendUsageSchema },
  /** #177 item 2: the AI claims check, the default 30-day window. No query is forwarded; links must be http(s) and rows carry no ids. */
  claims: { path: "/visibility/claims", schema: ClaimsCheckSchema },
  /** #177 item 5: the cited sources (owned, earned, competitor) and the gap questions, the default 30-day window. No query is forwarded. */
  gaps: { path: "/visibility/gap-list", schema: GapListSchema },
} as const satisfies Record<string, { path: string; schema: z.ZodType; map?: (b: never) => unknown }>;
/** UI10-L: the watch count for Settings > Usage. URLs and ids never leave the gateway. */
const PAGE_WATCHES = { path: "/page-watches", schema: PageWatchesBody, map: (b: z.infer<typeof PageWatchesBody>) => ({ count: b.watches.length }) };
type Route = { path: string; schema: z.ZodType; map?: (b: never) => unknown; runs?: "list" | "detail"; memory?: true };
/**
 * H13 (ADR #158 D5 step 1): the decision log for Settings, from H12. The body is checked against a strict mirror of the H12 schema, so only
 * ids, enums and times pass. No query is forwarded. Upstream 403 (agents server not in dev, or no identity) stays 403; any other failure is 503.
 */
const MEMORY: Route = { path: "/studio/memory", schema: DecisionLogSchema, memory: true };
/**
 * H5 (ADR #158 D1): GET /studio/runs?since and GET /studio/runs/:runId from H4, mapped onto RunRow so only RunRow fields reach the browser.
 * A bad cursor or run id is refused here (400) and never sent upstream. Upstream 404 on one run stays 404 (unknown or another project's run); every other failure is 503.
 */
function runsRoute(segs: string[], url: URL): Route | "bad" {
  if (segs.length === 2) {
    const id = segs[1]!;
    if (!isRunId(id)) return "bad";
    return { path: `/studio/runs/${encodeURIComponent(id)}`, schema: UpstreamRunDetailSchema, map: toRunDetail as (b: never) => unknown, runs: "detail" };
  }
  const since = url.searchParams.get("since");
  if (since !== null && !SinceCursor.safeParse(since).success) return "bad";
  const q = since === null ? "" : `?since=${encodeURIComponent(since)}`;
  return { path: `/studio/runs${q}`, schema: UpstreamRunListSchema, map: toRunList as (b: never) => unknown, runs: "list" };
}
const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
export type StudioGatewayDeps = { env: Record<string, string | undefined>; config: AgentsClientConfig | null; fetchFn?: typeof fetch; limiter?: RateLimiter };
const defaultLimiter = createRateLimiter({ max: 60, windowMs: 10 * 60_000 });
const unavailable = (route?: Route) => json({ error: "Studio is not available. Try again." }, route?.runs || route?.memory ? 503 : 502);

export async function handleStudio(request: Request, segs: string[], d: StudioGatewayDeps): Promise<Response> {
  const session = await requestSession(request, d.env);
  if (!session) return unauthenticated(d.env);
  const route: Route | "bad" | null =
    request.method !== "GET" ? null
      : segs[0] === "runs" && (segs.length === 1 || segs.length === 2) ? runsRoute(segs, new URL(request.url))
      : segs.length !== 1 ? null
      : segs[0] === "page-watches" ? PAGE_WATCHES : segs[0] === "memory" ? MEMORY : Object.hasOwn(ROUTES, segs[0]!) ? ROUTES[segs[0] as keyof typeof ROUTES] : null;
  if (route === "bad") return json({ error: "Bad request" }, 400);
  if (!route) return json({ error: "Not found" }, 404);
  if (!d.config) return json({ error: "Agents server is not configured" }, 503);
  if (!(d.limiter ?? defaultLimiter).hit(`${session.userId}:${hashIp(clientIp(request.headers), "studio")}`)) return json({ error: "Too many requests. Wait a moment." }, 429);
  try {
    const res = await (d.fetchFn ?? fetch)(`${d.config.baseUrl}${route.path}`, {
      method: "GET", signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${d.config.token}`, "x-wisentry-user": session.userId, "x-wisentry-project": session.projectId },
    });
    if (route.runs === "detail" && res.status === 404) return json({ error: "Not found" }, 404);
    if (route.memory && res.status === 403) return json({ error: "Not available" }, 403);
    if (!res.ok) { console.error("studio gateway: upstream", res.status); return unavailable(route); }
    const parsed = route.schema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) { console.error("studio gateway: upstream body failed validation"); return unavailable(route); }
    return json(route.map ? (route.map as (b: unknown) => unknown)(parsed.data) : parsed.data, 200);
  } catch (e) {
    console.error("studio gateway failed:", e instanceof Error ? e.name : "unknown");
    return unavailable(route);
  }
}
