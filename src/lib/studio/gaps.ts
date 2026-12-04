/**
 * #177 item 5: the sources AI answer engines cite for the founder's questions, labelled owned (his own site), earned (third-party) or
 * competitor, and the questions where a competitor shows and the brand does not. Read from the agents server through
 * GET /api/studio/gaps. Strict, so an id, a key or any stray field is rejected before the browser. Links must be http(s).
 * Prompt text, titles and competitor names are data shown as text, never markup or instructions.
 */
import { z } from "zod";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const HttpUrl = z.string().max(2000).regex(/^https?:\/\//i);
const Domain = z.string().min(1).max(253);
const Label = z.enum(["owned", "earned", "competitor"]);
const Surface = z.enum(["api", "scraped"]);
const count = z.number().int().min(0).max(100_000);

export const SourceRowSchema = z.strictObject({
  domain: Domain,
  label: Label,
  citations: count,
  questions: count,
  urls: z.array(z.strictObject({ url: HttpUrl, title: z.string().max(200), count })).max(3),
});
export const GapRowSchema = z.strictObject({
  promptText: z.string().max(2000),
  tags: z.array(z.string().max(60)).max(10),
  answers: count,
  gapAnswers: count,
  lastDay: Day,
  engines: z.array(z.strictObject({ engineId: z.string().max(40).regex(/^[a-z0-9-]+$/), surface: Surface })).max(20),
  competitors: z.array(z.string().max(200)).max(50),
  sources: z.array(z.strictObject({ domain: Domain, label: Label, count, urls: z.array(z.strictObject({ url: HttpUrl, title: z.string().max(200) })).max(3) })).max(8),
});
export const GapListSchema = z.strictObject({
  today: Day,
  window: z.strictObject({ from: Day, to: Day, days: z.union([z.literal(7), z.literal(30), z.literal(90)]) }),
  answers: count,
  questions: count,
  gapQuestions: count,
  ownedDomains: z.array(Domain).max(50),
  counts: z.strictObject({ owned: count, earned: count, competitor: count }),
  sources: z.array(SourceRowSchema).max(50),
  gaps: z.array(GapRowSchema).max(30),
});
export type SourceLabel = z.infer<typeof Label>;
export type SourceRow = z.infer<typeof SourceRowSchema>;
export type GapRow = z.infer<typeof GapRowSchema>;
export type GapList = z.infer<typeof GapListSchema>;

const LABELS: Record<SourceLabel, string> = { owned: "Your site", earned: "Third-party", competitor: "Competitor site" };
export const sourceLabelCopy = (label: SourceLabel): string => LABELS[label];

/** SAMPLE: illustrative only, shown when Studio is not in development. Not a real brand, answer or citation. */
export const SAMPLE_GAPS: GapList = {
  today: "2026-11-11",
  window: { from: "2026-10-13", to: "2026-11-11", days: 30 },
  answers: 12,
  questions: 4,
  gapQuestions: 2,
  ownedDomains: ["sample-brand.example.com"],
  counts: { owned: 3, earned: 9, competitor: 4 },
  sources: [
    { domain: "reviews.example.org", label: "earned", citations: 5, questions: 3, urls: [{ url: "https://reviews.example.org/sample-roundup", title: "Sample roundup", count: 4 }, { url: "https://reviews.example.org/sample-test", title: "Sample test", count: 1 }] },
    { domain: "rival.example.com", label: "competitor", citations: 4, questions: 2, urls: [{ url: "https://rival.example.com/sample-serum", title: "Sample rival product", count: 4 }] },
    { domain: "forum.example.net", label: "earned", citations: 4, questions: 2, urls: [{ url: "https://forum.example.net/sample-thread", title: "Sample thread", count: 4 }] },
    { domain: "sample-brand.example.com", label: "owned", citations: 3, questions: 2, urls: [{ url: "https://sample-brand.example.com/serum", title: "Sample product page", count: 3 }] },
  ],
  gaps: [
    {
      promptText: "Sample prompt: gentle vitamin C serum for sensitive skin", tags: ["compare"], answers: 3, gapAnswers: 3, lastDay: "2026-11-10",
      engines: [{ engineId: "chatgpt", surface: "api" }, { engineId: "perplexity", surface: "api" }], competitors: ["Sample Rival"],
      sources: [
        { domain: "reviews.example.org", label: "earned", count: 3, urls: [{ url: "https://reviews.example.org/sample-roundup", title: "Sample roundup" }] },
        { domain: "rival.example.com", label: "competitor", count: 2, urls: [{ url: "https://rival.example.com/sample-serum", title: "Sample rival product" }] },
      ],
    },
    {
      promptText: "Sample prompt: vitamin C serum with a refill option", tags: [], answers: 2, gapAnswers: 1, lastDay: "2026-11-08",
      engines: [{ engineId: "claude", surface: "api" }], competitors: ["Sample Rival"],
      sources: [{ domain: "forum.example.net", label: "earned", count: 1, urls: [{ url: "https://forum.example.net/sample-thread", title: "Sample thread" }] }],
    },
  ],
};
