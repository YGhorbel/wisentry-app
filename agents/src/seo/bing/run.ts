import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Leases } from "../../lease";
import type { BingConfig, BingTransport } from "./auth";
import { pullBing } from "./pull";
import type { BingStore } from "./store";

export const BING_LEASE = "bingPull";
const LEASE_TTL_MS = 10 * 60_000;
const DAYS = 28;

const input = z.object({ projectId: z.string().min(1).max(200) });

export type BingRunDeps = {
  config: BingConfig; transport: BingTransport; store: BingStore; leases: Leases; clock?: () => Date;
  /** The project's own site (stored setting, else the brief's source URL). Never taken from a request. */
  siteUrl: (projectId: string) => Promise<string | undefined>;
};
export type BingRunResult =
  | { status: "not_configured"; reason: string }
  | { status: "no_site" }
  | { status: "skipped"; reason: string }
  | { status: "busy" }
  | { status: "error"; message: string }
  | { status: "ok"; id: string; queries: number; pages: number; sitemaps: number };

/**
 * One scheduled Bing pull for one project, like runGscPull. Safe to fire repeatedly: with no key it returns "not_configured" before
 * any lookup, lease or call; a second fire in the same UTC day for the same site is a no-op; a held lease means another run is working.
 * Never throws, and its results hold no key, site, query text or response body.
 */
export async function runBingPull(deps: BingRunDeps, raw: { projectId: string }): Promise<BingRunResult> {
  if (!deps.config.configured) return { status: "not_configured", reason: deps.config.reason };
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { status: "error", message: "Invalid Bing pull request" };
  const { projectId } = parsed.data;
  let siteUrl: string | undefined;
  try { siteUrl = await deps.siteUrl(projectId); } catch { return { status: "error", message: "Could not read the project's site" }; }
  if (!siteUrl) return { status: "no_site" };
  const now = (deps.clock ?? (() => new Date()))();
  const holder = `bing_${randomUUID()}`;
  try {
    if (!(await deps.leases.acquire(projectId, BING_LEASE, holder, LEASE_TTL_MS, now))) return { status: "busy" };
  } catch {
    return { status: "error", message: "Could not take the Bing lease" };
  }
  try {
    const last = await deps.store.latest(projectId);
    if (last && last.pull.siteUrl === siteUrl && last.pull.pulledAt.slice(0, 10) === now.toISOString().slice(0, 10)) return { status: "skipped", reason: "already pulled today" };
    const out = await pullBing({ config: deps.config, transport: deps.transport, store: deps.store, projectId, siteUrl, now, days: DAYS });
    if (out.status === "ok") return { status: "ok", id: out.id, queries: out.queries, pages: out.pages, sitemaps: out.sitemaps };
    return out.status === "error" ? { status: "error", message: out.message } : out;
  } catch {
    return { status: "error", message: "Bing run failed" };
  } finally {
    await deps.leases.release(projectId, BING_LEASE, holder).catch(() => undefined);
  }
}
