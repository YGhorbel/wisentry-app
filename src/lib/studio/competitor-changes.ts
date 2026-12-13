/**
 * "What did competitors change?" in the Studio (#177 item 3). A list answer, not a chart: per change on a watched competitor page,
 * the page, its kind, the day, a short summary, exactly one drafted reply and the source link. Built from the dashboard's
 * `competitorChanges` view (live from GET /page-watches/changes, sample on example hosts); no model, nothing sent, nothing logged.
 * Client safe: zod and types only.
 */
import { z } from "zod";
import type { CompetitorChangesView, CompetitorPageKind } from "@/lib/dashboard/source/gtm-types";
import type { RangeDays } from "@/lib/dashboard/data";

export const COMPETITOR_CHANGES_MAX = 20;

export const PAGE_KIND_LABELS: Readonly<Record<CompetitorPageKind, string>> = {
  pricing: "Pricing page", changelog: "Changelog", homepage: "Homepage", integrations: "Integrations page", other: "Watched page",
};

/** Links become hrefs, so only http(s). */
const webUrl = z.string().max(2048).refine((u) => {
  try { const p = new URL(u).protocol; return p === "https:" || p === "http:"; } catch { return false; }
});

/** `data` for the competitor-changes widget. `days` is the window the review read (the 90-day range reads 30). */
export const CompetitorChangesDataSchema = z.object({
  range: z.union([z.literal(7), z.literal(30), z.literal(90)]), model: z.string().min(1), days: z.number().int().min(1).max(30),
  items: z.array(z.object({
    id: z.string().min(1), competitor: z.string().min(1).max(200), page: webUrl,
    kind: z.enum(["pricing", "changelog", "homepage", "integrations", "other"]),
    when: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), summary: z.string().min(1).max(240),
    draft: z.object({ text: z.string().min(1).max(600), status: z.literal("draft") }),
    sourceUrl: webUrl,
  })).max(COMPETITOR_CHANGES_MAX),
});
export type CompetitorChangesData = z.infer<typeof CompetitorChangesDataSchema>;

export function competitorChangesData(view: CompetitorChangesView, range: RangeDays, model: string): { title: string; data: unknown } {
  return {
    title: `What competitors changed, ${view.days} days`,
    data: {
      range, model, days: view.days,
      items: view.changes.slice(0, COMPETITOR_CHANGES_MAX).map((c) => ({
        id: c.eventId, competitor: c.competitor, page: c.page, kind: c.kind, when: c.day, summary: c.summary,
        draft: { text: c.draft.text, status: c.draft.status }, sourceUrl: c.sourceUrl,
      })),
    },
  };
}
