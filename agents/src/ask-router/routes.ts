import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import type { RouteResult } from "./router";

const MAX_BODY_BYTES = 2048;
const AskBody = z.strictObject({ text: z.string().trim().min(1).max(500) });

/** The body, capped at 2 KB while it streams in (same reader as capability/routes.ts). Null when it is too big, empty or not JSON. */
async function readJson(req: Request): Promise<unknown | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES || !req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
    if (done || !value) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) { void reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  if (size === 0) return null;
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return null; }
}

/**
 * POST /studio/route (founder chat step 6): the gateway sends one founder ask and gets back a showable widget id or "none", with the
 * stage that decided and the outcome. The project comes only from the trusted gateway headers. 200 with the result, 400 on a bad body,
 * 401 without a trusted identity, 503 if routing throws. The ask is never logged or echoed. Mounted outside production only, and dev only
 * like the other studio routes (FC-G1): 403 outside DEPLOY_ENV=development, checked first. `env` defaults to the process env.
 */
export function createRouterRoutes(d: { internalToken: string; route: (projectId: string, text: string, signal?: AbortSignal) => Promise<RouteResult>; env?: Record<string, string | undefined> }) {
  const env = d.env ?? process.env;
  return [
    registerApiRoute("/studio/route", { method: "POST", handler: async (c) => {
      if (env.DEPLOY_ENV !== "development") return c.json({ error: "Forbidden" }, 403);
      const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), d.internalToken);
      if (!id) return c.json({ error: "Unauthorized" }, 401);
      const parsed = AskBody.safeParse(await readJson(c.req.raw));
      if (!parsed.success) return c.json({ error: "Invalid request" }, 400);
      try {
        const r = await d.route(id.projectId, parsed.data.text, c.req.raw.signal);
        return c.json({ widgetId: r.widgetId, stage: r.stage, outcome: r.outcome }, 200);
      } catch (e) {
        logFailure("router.route", e);
        return c.json({ error: "Unavailable" }, 503);
      }
    } }),
  ];
}
