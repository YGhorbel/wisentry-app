import { z } from "zod";

/**
 * Replies of the GTM agents routes. Objects are not strict: a field the server adds later (for example
 * `removed_only` counts or a new issue kind) is ignored, not an error. Enum-like fields read an unknown value as a safe fallback.
 */
const robots = z.string().transform((s): "found" | "missing" | "unknown" => (s === "found" || s === "missing" ? s : "unknown"));
const purpose = z.enum(["training", "search", "user-fetch", "other"]).catch("other");

export const AiAccessReply = z.object({
  runId: z.string(), origin: z.string(), finishedAt: z.string(),
  robots,
  bots: z.array(z.object({
    bot: z.string(), vendor: z.string(), purpose,
    state: z.enum(["allowed", "blocked", "partial"]),
    pagesBlocked: z.number().int(), pagesChecked: z.number().int(),
  })),
  llms: z.object({
    state: z.enum(["present", "missing", "blocked", "error"]).catch("error"),
    bytes: z.number().optional(), hasH1: z.boolean().optional(),
  }),
  evidence: z.object({
    noLogData: z.boolean(),
    bots: z.array(z.object({ bot: z.string(), claimed: z.number(), verified: z.number(), daysSeen: z.number(), lastDay: z.string().optional(), blockedButCrawling: z.boolean() })),
  }).nullable().default(null),
});
export type AiAccessReply = z.infer<typeof AiAccessReply>;

export const PromptResearchReply = z.object({
  pullId: z.string().nullable(),
  ranked: z.array(z.object({
    rank: z.number().int(), promptId: z.string(), text: z.string(),
    source: z.enum(["brief", "user", "suggested", "search_console"]),
    enabled: z.boolean(), impressions: z.number(), clicks: z.number(),
    signal: z.enum(["search_console", "none"]).catch("none"),
  })),
});
export type PromptResearchReply = z.infer<typeof PromptResearchReply>;

export const PageWatchesReply = z.object({
  watches: z.array(z.object({
    id: z.string(), entityId: z.string(), url: z.string(),
    status: z.string().transform((s): "active" | "js_shell" | "fetch_failed" | "unknown" => (s === "active" || s === "js_shell" || s === "fetch_failed" ? s : "unknown")),
    lastCheckedAt: z.string().optional(), truncated: z.boolean().optional(),
  })),
});
export type PageWatchesReply = z.infer<typeof PageWatchesReply>;

const webUrl = z.string().max(2048).refine((u) => { try { const p = new URL(u).protocol; return p === "https:" || p === "http:"; } catch { return false; } });

/**
 * GET /page-watches/changes (#177 item 3). Links must be web links (they become hrefs), the reply must be a draft (anything else is
 * refused, never shown as sent), and lengths are capped at what the server sends. An unknown kind or change type reads as a safe fallback.
 */
export const CompetitorChangesReply = z.object({
  days: z.number().int(),
  changes: z.array(z.object({
    eventId: z.string().max(100), watchId: z.string().max(100).nullable(), entityId: z.string().max(100), competitor: z.string().max(200),
    page: webUrl,
    kind: z.enum(["pricing", "changelog", "homepage", "integrations", "other"]).catch("other"),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    summary: z.string().max(240),
    changeType: z.enum(["price", "new_text"]).catch("new_text"),
    draft: z.object({ templateKey: z.string().max(60), text: z.string().max(600), status: z.literal("draft") }),
    sourceUrl: webUrl,
    evidenceIds: z.array(z.string().max(100)).max(10),
  })).max(20),
});
export type CompetitorChangesReply = z.infer<typeof CompetitorChangesReply>;
