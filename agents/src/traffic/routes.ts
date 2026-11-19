import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import type { Ga4RunResult, RunGa4Input } from "./ga4/run";
import { ingestLog } from "./logs/ingest";
import type { RangeMap } from "./logs/ranges";
import type { CrawlerStore } from "./logs/store";

/** A log upload larger than this is refused (413). Large logs are uploaded one day or one slice at a time. */
export const MAX_LOG_BYTES = 20 * 1024 * 1024;

const Format = z.enum(["auto", "common", "combined", "cloudfront"]).default("auto");

export type TrafficRouteDeps = {
  internalToken: string;
  crawler: CrawlerStore;
  /** Vendor IP ranges used to mark hits verified; an empty map means every hit is "claimed". */
  ranges: RangeMap;
  /** When set, POST /traffic/ga4/pull is registered. Left out, the route does not exist. */
  pullGa4?: (input: RunGa4Input) => Promise<Ga4RunResult>;
};

class TooLarge extends Error {}

/** The body as chunks, counting bytes as they arrive: a chunked body past the cap stops being read, whatever its headers say. */
async function* capped(body: ReadableStream<Uint8Array>, max: number): AsyncGenerator<Uint8Array> {
  const reader = body.getReader();
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      size += value.byteLength;
      if (size > max) throw new TooLarge();
      yield value;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

/**
 * POST /traffic/ga4/pull: one GA4 referral pull for the caller's own project (the project comes from the gateway headers, never the body,
 * which is not read). Not configured is 200, busy 409, a Google failure 502.
 * POST /traffic/logs?format=auto|common|combined|cloudfront: an uploaded access log as the raw body. Replies hold counts only.
 * 413 over MAX_LOG_BYTES, 400 for an empty body or unknown format, 422 when no line parses. Raw lines and IPs are never stored or logged.
 */
export function createTrafficRoutes(deps: TrafficRouteDeps) {
  const routes = [
    registerApiRoute("/traffic/logs", { method: "POST", handler: async (c) => {
      const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
      if (!id) return c.json({ error: "Forbidden" }, 403);
      const format = Format.safeParse(new URL(c.req.url).searchParams.get("format") ?? undefined);
      if (!format.success) return c.json({ error: "Unknown log format" }, 400);
      if (Number(c.req.header("content-length") ?? 0) > MAX_LOG_BYTES) return c.json({ error: "Upload too large" }, 413);
      const body = c.req.raw.body;
      if (!body) return c.json({ error: "Empty upload" }, 400);
      try {
        const out = await ingestLog(deps.crawler, id.projectId, capped(body, MAX_LOG_BYTES), { format: format.data, ranges: deps.ranges });
        if (out.stats.parsed === 0) return c.json({ error: out.stats.lines === 0 ? "Empty upload" : "No recognisable log lines", stats: out.stats }, out.stats.lines === 0 ? 400 : 422);
        return c.json(out);
      } catch (e) {
        if (e instanceof TooLarge) return c.json({ error: "Upload too large" }, 413);
        logFailure("traffic.logs", e);
        return c.json({ error: "Unavailable" }, 503);
      }
    } }),
  ];
  const pull = deps.pullGa4;
  if (pull) {
    routes.push(registerApiRoute("/traffic/ga4/pull", { method: "POST", handler: async (c) => {
      const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
      if (!id) return c.json({ error: "Forbidden" }, 403);
      try {
        const out = await pull({ projectId: id.projectId });
        return c.json(out, out.status === "busy" ? 409 : out.status === "error" ? 502 : 200);
      } catch (e) { logFailure("traffic.ga4.pull", e); return c.json({ error: "Unavailable" }, 503); }
    } }));
  }
  return routes;
}
