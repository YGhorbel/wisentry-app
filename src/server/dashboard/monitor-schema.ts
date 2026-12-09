import { z } from "zod";

/**
 * Replies of GET /monitor/alerts and GET /monitor/mentions (A6). Objects are not strict: a field the server adds later is ignored.
 * Enums are strict, so a reply that does not match the contract is `bad_data`, never a guessed label.
 */
const scalar = z.union([z.number(), z.string(), z.boolean(), z.null()]);

export const MonitorAlertsReply = z.object({
  alerts: z.array(z.object({
    id: z.string(),
    rule: z.enum(["theme_recurring", "theme_growing", "visibility_drop", "competitor_entered", "competitor_event"]),
    subjectKind: z.enum(["theme", "entity", "event"]),
    subjectId: z.string(),
    day: z.string(),
    before: z.record(z.string(), scalar),
    after: z.record(z.string(), scalar),
    evidenceIds: z.array(z.string()),
    status: z.enum(["routed", "counted", "suppressed"]),
    reason: z.string().optional(),
    createdAt: z.string(),
  })).max(500),
});
export type MonitorAlertsReply = z.infer<typeof MonitorAlertsReply>;

export const ListenerMentionsReply = z.object({
  mentions: z.array(z.object({
    id: z.string().max(64),
    source: z.string().max(64),
    kind: z.enum(["pain", "hiring", "funding", "mention"]),
    title: z.string().max(300),
    url: z.string().max(2000),
    community: z.string().max(200).optional(),
    postedAt: z.string().optional(),
    firstSeenAt: z.string(),
    label: z.enum(["request", "complaint", "switching", "question", "other"]).optional(),
    intentStrength: z.enum(["high", "medium", "low", "none"]).optional(),
  })).max(200),
});
export type ListenerMentionsReply = z.infer<typeof ListenerMentionsReply>;
