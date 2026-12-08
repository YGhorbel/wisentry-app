import { z } from "zod";
import { MAX_PAGE_CAP } from "./seo/types";
import type { VisStore } from "./visibility/store";

/**
 * Q5 (2026-11-19): the founder may lower the crawl page cap per project. The setting can only lower a cap, never raise it:
 * the SEO crawl and the Listener each keep their own wired ceiling (SEO 50, Listener LISTENER_MAX_PAGES or 100) and take
 * the lower of the two. No setting (null) keeps today's behaviour.
 */
export const CRAWL_PAGE_CAP_MAX = MAX_PAGE_CAP;
/** A whole number of pages from 1 to the crawl's hard ceiling. */
export const CrawlPageCap = z.number().int().min(1).max(CRAWL_PAGE_CAP_MAX);

/** The cap a run uses: the lower of the setting and the ceiling. A missing or invalid setting gives the ceiling. */
export function effectivePageCap(setting: number | null | undefined, ceiling: number): number {
  const s = CrawlPageCap.safeParse(setting);
  return s.success ? Math.min(s.data, ceiling) : ceiling;
}

/** Reads one project's setting. A store error is thrown so the caller can stop before it fetches anything. */
export const crawlCapSetting = (store: Pick<VisStore, "getSettings">) => async (projectId: string): Promise<number | null> =>
  (await store.getSettings(projectId)).crawlPageCap ?? null;
