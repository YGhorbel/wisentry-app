import { z } from "zod";

/**
 * Q5: the per-project crawl page cap. Mirrors agents/src/crawl-cap.ts (the root cannot import the agents package): 200 is the
 * crawl's hard ceiling, MAX_PAGE_CAP in agents/src/seo/types.ts. The agents server validates again and only ever lowers its own cap.
 */
export const CRAWL_PAGE_CAP_MAX = 200;
export const CrawlPageCap = z.number().int().min(1).max(CRAWL_PAGE_CAP_MAX);
