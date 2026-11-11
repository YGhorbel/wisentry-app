import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { checkRequestUrl, type Lookup } from "./guard";

export type RenderFailure = "invalid_url" | "blocked_address" | "robots_disallowed" | "http_error" | "timeout" | "too_large" | "bad_content_type" | "render_failed" | "busy";
export type RenderResult =
  | { ok: true; finalUrl: string; status: number; html: string; visibleText: string }
  | { ok: false; reason: RenderFailure; status?: number };

export type HandlerDeps = {
  token: string;
  lookup: Lookup;
  render: (url: string) => Promise<RenderResult>;
  maxInFlight: number;
  /** False when the browser side has died: /health then answers 503 so an orchestrator replaces the task. */
  healthy?: () => boolean;
};

const MAX_BODY_CHARS = 4096;
const Body = z.object({ url: z.string().min(1).max(2048) });
const json = (body: unknown, status = 200) => Response.json(body, { status });

function tokenOk(header: string | null, token: string): boolean {
  const given = header?.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Pure request handler (Fetch API types) so it is testable without a socket or a browser. */
export function createHandler(deps: HandlerDeps) {
  let inFlight = 0;
  return async function handle(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path === "/health") return deps.healthy && !deps.healthy() ? json({ ok: false }, 503) : json({ ok: true });
    if (path !== "/render") return json({ error: "not found" }, 404);
    if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
    if (!tokenOk(req.headers.get("authorization"), deps.token)) return json({ error: "unauthorized" }, 401);

    const text = await req.text();
    if (text.length > MAX_BODY_CHARS) return json({ error: "invalid request" }, 400);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return json({ error: "invalid request" }, 400);
    }
    const parsed = Body.safeParse(raw);
    if (!parsed.success) return json({ error: "invalid request" }, 400);

    const verdict = await checkRequestUrl(parsed.data.url, deps.lookup);
    if (!verdict.ok) return json({ ok: false, reason: verdict.reason });

    if (inFlight >= deps.maxInFlight) return json({ ok: false, reason: "busy" }, 503);
    inFlight++;
    try {
      return json(await deps.render(parsed.data.url));
    } catch (e) {
      console.warn(JSON.stringify({ level: "warn", step: "render", errClass: e instanceof Error ? e.constructor.name : typeof e }));
      return json({ ok: false, reason: "render_failed" });
    } finally {
      inFlight--;
    }
  };
}
