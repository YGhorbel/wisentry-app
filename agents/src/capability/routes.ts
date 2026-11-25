import { registerApiRoute } from "@mastra/core/server";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import { MissInputSchema } from "./schema";
import type { CapabilityMissStore } from "./store";

const MAX_BODY_BYTES = 1024;

/** The body, capped at 1 KB while it streams in (same reader as onboarding/routes.ts). Null when it is too big, empty or not JSON. */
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
 * POST /studio/capability-misses (founder chat step 3): the gateway counts one ask the chat could not answer, as a group, the closest
 * widget id and a reason. The project comes only from the trusted gateway headers (internal bearer token), never the body.
 * Dev only (FC-G1): 403 outside DEPLOY_ENV=development, checked first. `env` defaults to the process env.
 * 204 on success, 400 on a bad body, 403 without a trusted identity (as the studio and inbox routes), 503 when the store fails.
 * The log line holds reason and group only.
 */
export function createCapabilityMissRoutes(d: { internalToken: string; store: CapabilityMissStore; clock?: () => Date; env?: Record<string, string | undefined> }) {
  const clock = d.clock ?? (() => new Date());
  const env = d.env ?? process.env;
  return [
    registerApiRoute("/studio/capability-misses", { method: "POST", handler: async (c) => {
      if (env.DEPLOY_ENV !== "development") return c.json({ error: "Forbidden" }, 403);
      const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), d.internalToken);
      if (!id) return c.json({ error: "Forbidden" }, 403);
      const parsed = MissInputSchema.safeParse(await readJson(c.req.raw));
      if (!parsed.success) return c.json({ error: "Invalid request" }, 400);
      try { await d.store.record(id.projectId, parsed.data, clock()); }
      catch (e) { logFailure("capability.miss", e); return c.json({ error: "Unavailable" }, 503); }
      console.info(JSON.stringify({ event: "capability_miss", reason: parsed.data.reason, group: parsed.data.widgetGroup }));
      return new Response(null, { status: 204 });
    } }),
  ];
}
