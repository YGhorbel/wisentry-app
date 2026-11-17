import { z } from "zod";

/** GET /seo/view from the agents server. Validated here; a wrong shape is "bad_data", never rendered. */
const Row = z.object({ key: z.string(), clicks: z.number(), impressions: z.number(), ctr: z.number(), position: z.number() });
const Severity = z.enum(["error", "warning", "info"]);

export const SeoReply = z.object({
  gsc: z.object({
    siteUrl: z.string(), startDate: z.string(), endDate: z.string(), windowDays: z.number().int().min(1), pulledAt: z.string(),
    totals: z.object({ clicks: z.number(), impressions: z.number(), ctr: z.number(), position: z.number() }),
    queries: z.array(Row), pages: z.array(Row),
    sitemaps: z.object({ count: z.number(), submitted: z.number(), indexed: z.number(), errors: z.number(), warnings: z.number() }),
  }).nullable(),
  crawl: z.object({
    origin: z.string(), finishedAt: z.string(), pages: z.number().int(), capped: z.boolean(),
    counts: z.object({ error: z.number(), warning: z.number(), info: z.number() }),
    issues: z.array(z.object({ kind: z.string(), severity: Severity, count: z.number().int(), pageUrls: z.array(z.string()) })),
  }).nullable(),
});
export type SeoReply = z.infer<typeof SeoReply>;
