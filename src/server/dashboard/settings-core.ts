import { z } from "zod";
import { CrawlPageCap } from "@/lib/dashboard/crawl-cap";
import { ENGINE_IDS } from "@/lib/dashboard/data";
import type { Session } from "@/server/agents/session";
import type { RateLimiter } from "@/server/agents/rate-limit";
import { readDashboardConfig } from "./config";
import { agentsSendJson } from "./live";
import { logDash } from "./log";

/**
 * Writes behind the dashboard settings forms. The logic lives here, with injected dependencies, so it is tested without Next;
 * src/app/dashboard/settings/actions.ts wraps each one as a Server Action. The agents server validates again.
 */
const Name = z.string().trim().min(1).max(120);
const Tag = z.string().trim().min(1).max(40);
const SettingsPatch = z.object({
  engines: z.array(z.string().max(40)).max(ENGINE_IDS.length).optional(), cadence: z.enum(["daily", "weekly"]).optional(), timezone: z.string().max(60).optional(), paused: z.boolean().optional(),
  maxUsdRun: z.number().min(0).max(5).optional(), maxUsdMonth: z.number().min(0).max(100).optional(),
  crawlPageCap: CrawlPageCap.nullable().optional(), // Q5: whole pages, 1 to 200; null clears the setting
}).strict();
const ID = z.string().regex(/^(ent|prm)_[a-z0-9]{20}$/);
const ENTITY_ID = z.string().regex(/^ent_[a-z0-9]{20}$/);
const WATCH_ID = z.string().regex(/^pw_[a-z0-9]{20}$/);
/** http or https only; the agents server then insists on https, no query and a competitor host. */
const WatchUrl = z.string().trim().min(1).max(500).refine((v) => {
  try { const p = new URL(v).protocol; return p === "https:" || p === "http:"; } catch { return false; }
});

export const ActionInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("settings"), patch: SettingsPatch }),
  z.object({ type: z.literal("saveEntity"), id: ID.optional(), name: Name, domains: z.array(z.string().trim().min(1).max(120)).max(10).optional(), aliases: z.array(z.string().trim().min(1).max(80)).max(10).optional(), enabled: z.boolean().optional() }),
  z.object({ type: z.literal("removeEntity"), id: ID }),
  z.object({ type: z.literal("savePrompt"), text: z.string().trim().min(5).max(400), tags: z.array(Tag).max(10).optional() }),
  z.object({ type: z.literal("setPrompt"), id: ID, enabled: z.boolean().optional(), tags: z.array(Tag).max(10).optional() }),
  z.object({ type: z.literal("addWatch"), entityId: ENTITY_ID, url: WatchUrl }).strict(),
  z.object({ type: z.literal("removeWatch"), id: WATCH_ID }).strict(),
]);
export type ActionInput = z.infer<typeof ActionInput>;

export type ActionResult = { ok: true } | { ok: false; code: "sample" | "invalid" | "unavailable" | "rate_limited" | "bad_data" | "rejected"; error?: string };

export type ActionDeps = {
  env: Record<string, string | undefined>;
  getSession(): Session | Promise<Session>;
  limiter: RateLimiter;
  /** Expires the cached dashboard reads of one project (updateTag, which only works inside a Server Action). */
  invalidate(tag: string): void;
  fetchFn?: typeof fetch;
};

/** Only the listed keys that are set: the agents routes are strict and reject anything else. */
function pick<T extends object>(o: T, keys: (keyof T)[]): Partial<T> {
  const out: Partial<T> = {};
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k];
  return out;
}

type Call = { method: "POST" | "PATCH" | "DELETE"; path: string; body?: unknown };
function toCall(a: ActionInput): Call {
  switch (a.type) {
    case "settings": return { method: "PATCH", path: "/visibility/settings", body: a.patch };
    case "saveEntity": { const body = pick(a, ["name", "domains", "aliases", "enabled"]); return a.id ? { method: "PATCH", path: `/visibility/entities/${a.id}`, body } : { method: "POST", path: "/visibility/entities", body }; }
    case "removeEntity": return { method: "DELETE", path: `/visibility/entities/${a.id}` };
    case "savePrompt": return { method: "POST", path: "/visibility/prompts", body: pick(a, ["text", "tags"]) };
    case "addWatch": return { method: "POST", path: "/page-watches", body: { entityId: a.entityId, url: a.url } };
    case "removeWatch": return { method: "DELETE", path: `/page-watches/${a.id}` };
    case "setPrompt": return { method: "PATCH", path: `/visibility/prompts/${a.id}`, body: pick(a, ["enabled", "tags"]) };
  }
}

export async function runAction(deps: ActionDeps, input: unknown): Promise<ActionResult> {
  const parsed = ActionInput.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid" };
  const cfg = readDashboardConfig(deps.env);
  if (cfg.source !== "live" || !cfg.agents) return { ok: false, code: "sample" };
  let session: Session;
  try { session = await deps.getSession(); } catch { return { ok: false, code: "unavailable" }; }
  const t0 = Date.now();
  if (!deps.limiter.hit(session.userId)) return { ok: false, code: "rate_limited" };
  const call = toCall(parsed.data);
  const r = await agentsSendJson(cfg.agents, session, call.method, call.path, call.body, z.unknown(), deps.fetchFn);
  const ms = Date.now() - t0;
  if (r.kind === "ok") {
    deps.invalidate(`dash:${session.projectId}`);
    logDash("dash_load", { projectId: session.projectId, section: `write_${parsed.data.type}`, status: "ok", ms });
    return { ok: true };
  }
  const code = r.kind === "rejected" ? "rejected" : r.kind === "not_found" ? "rejected" : r.code;
  logDash("dash_load", { projectId: session.projectId, section: `write_${parsed.data.type}`, status: "error", ms, code });
  return { ok: false, code, ...(r.kind === "rejected" ? { error: r.error } : {}) };
}
