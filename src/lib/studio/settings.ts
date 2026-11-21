/**
 * Studio settings (UI10): memory items and usage counts, labelled SAMPLE data.
 * No memory or usage route exists upstream yet, so nothing here is read from a server.
 * Usage is counts only, never money. The memory text below is illustrative, not a real founder decision.
 */
import { z } from "zod";

export const MemoryItemSchema = z.strictObject({
  id: z.string().min(1).max(200),
  kind: z.enum(["decision", "preference", "fact"]),
  text: z.string().min(1).max(280),
  savedAt: z.iso.datetime(),
});
export type MemoryItem = z.infer<typeof MemoryItemSchema>;
export const MemoryListSchema = z.strictObject({ items: z.array(MemoryItemSchema).max(200) });

export const UsageSchema = z.strictObject({
  runs: z.number().int().min(0),
  sourcesRead: z.number().int().min(0),
  questionsAsked: z.number().int().min(0),
  watchesUsed: z.number().int().min(0),
  watchesCap: z.number().int().min(0),
});
export type Usage = z.infer<typeof UsageSchema>;

/** UI10-L: gateway GET /api/studio/page-watches returns the count only, never a URL. */
export const WatchCountSchema = z.strictObject({ count: z.number().int().min(0) });

export const MEMORY_KIND_LABEL = { decision: "Decision", preference: "Preference", fact: "Fact" } as const;

export const SAMPLE_MEMORY: { sample: true; items: MemoryItem[] } = {
  sample: true,
  items: [
    { id: "mem_sample_1", kind: "decision", text: "[SAMPLE] Focus on the first ten paying customers before new markets.", savedAt: "2026-11-10T09:00:00.000Z" },
    { id: "mem_sample_2", kind: "preference", text: "[SAMPLE] Keep answers short and lead with the evidence.", savedAt: "2026-11-12T14:30:00.000Z" },
    { id: "mem_sample_3", kind: "fact", text: "[SAMPLE] The product is a mobile app for habit tracking.", savedAt: "2026-11-14T08:15:00.000Z" },
  ],
};

/** Illustrative counts: invented, not a claim about a real month. */
export const SAMPLE_USAGE: { sample: true; usage: Usage } = {
  sample: true,
  usage: { runs: 42, sourcesRead: 310, questionsAsked: 17, watchesUsed: 3, watchesCap: 5 },
};
