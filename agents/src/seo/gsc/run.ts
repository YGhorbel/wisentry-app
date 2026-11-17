import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Leases } from "../../lease";
import type { GscConfig, GscTransport } from "./auth";
import { pullGsc } from "./pull";
import type { GscStore } from "./store";
import { windowDays } from "./store";

export const GSC_LEASE = "gscPull";
const LEASE_TTL_MS = 10 * 60_000;
const DEFAULT_DAYS = 28;

const input = z.object({
  projectId: z.string().min(1).max(200),
  /** A domain property ("sc-domain:example.com") or a URL-prefix property ("https://example.com/"). */
  siteUrl: z.string().min(1).max(300).regex(/^(sc-domain:[a-z0-9.-]+|https?:\/\/\S+)$/i),
  days: z.number().int().min(1).max(480).default(DEFAULT_DAYS),
  inspectUrls: z.array(z.string().url().max(2000)).max(50).optional(),
});
export type RunGscInput = z.input<typeof input>;

export type GscRunDeps = {
  config: GscConfig; transport: GscTransport; store: GscStore; leases: Leases; clock?: () => Date;
};
export type GscRunResult =
  | { status: "not_configured"; reason: string }
  | { status: "skipped"; reason: string }
  | { status: "busy" }
  | { status: "error"; message: string }
  | { status: "ok"; id: string; queries: number; pages: number; sitemaps: number; inspections: number; inspectionErrors: number };

const sameUtcDay = (a: string, b: Date) => a.slice(0, 10) === b.toISOString().slice(0, 10);

/**
 * One scheduled Search Console pull for one project. Safe to fire repeatedly: with no key it returns
 * "not_configured" before taking a lease or making a call; a second fire in the same UTC day for the
 * same window is a no-op; a held lease means another run is working. Never throws, and its results
 * hold no key, path, token or response body.
 */
export async function runGscPull(deps: GscRunDeps, raw: RunGscInput): Promise<GscRunResult> {
  if (!deps.config.configured) return { status: "not_configured", reason: deps.config.reason };
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { status: "error", message: "Invalid Search Console pull request" };
  const { projectId, siteUrl, days, inspectUrls } = parsed.data;
  const now = (deps.clock ?? (() => new Date()))();
  const holder = `gsc_${randomUUID()}`;
  try {
    if (!(await deps.leases.acquire(projectId, GSC_LEASE, holder, LEASE_TTL_MS, now))) return { status: "busy" };
  } catch {
    return { status: "error", message: "Could not take the Search Console lease" };
  }
  try {
    const last = await deps.store.latest(projectId, days);
    if (last && windowDays(last.pull) === days && last.pull.siteUrl === siteUrl && sameUtcDay(last.pull.pulledAt, now)) {
      return { status: "skipped", reason: "already pulled today" };
    }
    return await pullGsc({ config: deps.config, transport: deps.transport, store: deps.store, projectId, siteUrl, now, days, inspectUrls });
  } catch {
    return { status: "error", message: "Search Console run failed" };
  } finally {
    await deps.leases.release(projectId, GSC_LEASE, holder).catch(() => undefined);
  }
}
