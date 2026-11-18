import { randomUUID } from "node:crypto";
import type { Leases } from "../lease";
import type { CrawlDeps } from "./crawl";
import { runCrawl, type CrawlRunOutcome } from "./run";
import type { CrawlStore } from "./store";

export const CRAWL_LEASE = "seoCrawl";
const LEASE_TTL_MS = 15 * 60_000;

export type CrawlTriggerDeps = {
  store: CrawlStore; leases: Leases; crawl: CrawlDeps;
  /** The project's own site (from its brief). Never taken from a request. */
  siteUrl: (projectId: string) => Promise<string | undefined>;
  pageCap: number; throttleMs: number; clock?: () => Date;
};
export type CrawlTriggerResult =
  | { status: "no_site" }
  | { status: "busy" }
  | { status: "error"; message: string }
  | ({ status: "ok" } & Pick<CrawlRunOutcome, "runId" | "pages" | "capped" | "blockedByRobots" | "counts">);

const isHttp = (u: string) => { try { return ["http:", "https:"].includes(new URL(u).protocol); } catch { return false; } };

/**
 * One technical crawl of one project's own site, with a per-project lease so two cannot overlap.
 * Never throws; the result holds counts only (no URL, page text or error detail).
 */
export async function runCrawlForProject(deps: CrawlTriggerDeps, projectId: string): Promise<CrawlTriggerResult> {
  let site: string | undefined;
  try { site = await deps.siteUrl(projectId); } catch { return { status: "error", message: "Could not read the project's site" }; }
  if (!site || !isHttp(site)) return { status: "no_site" };
  const holder = `crawl_${randomUUID()}`;
  try {
    if (!(await deps.leases.acquire(projectId, CRAWL_LEASE, holder, LEASE_TTL_MS, (deps.clock ?? (() => new Date()))()))) return { status: "busy" };
  } catch { return { status: "error", message: "Could not take the crawl lease" }; }
  try {
    const o = await runCrawl({ projectId, startUrl: site, pageCap: deps.pageCap, throttleMs: deps.throttleMs, store: deps.store, deps: deps.crawl });
    return { status: "ok", runId: o.runId, pages: o.pages, capped: o.capped, blockedByRobots: o.blockedByRobots, counts: o.counts };
  } catch { return { status: "error", message: "Crawl failed" }; }
  finally { await deps.leases.release(projectId, CRAWL_LEASE, holder).catch(() => undefined); }
}
