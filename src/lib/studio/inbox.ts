/**
 * Studio inbox (UI6): zod schemas for the list (`GET /api/studio/inbox`) and for an answer (`POST /api/inbox/:id/decide`), plus labelled SAMPLE rows.
 * Types and labels live in `@/lib/dashboard/inbox` (P10); this file only validates at the boundary.
 * Every item holds ids and numbers only, never text from a post or a founder.
 */
import { z } from "zod";
import type { InboxItem, InboxList } from "@/lib/dashboard/inbox";

export { INBOX_ACTION_LABEL, INBOX_GATE_LABEL, inboxActionLabel } from "@/lib/dashboard/inbox";
export type { InboxAction, InboxCost, InboxDecidedBy, InboxItem, InboxList } from "@/lib/dashboard/inbox";

const isoDate = z.iso.datetime();
export const InboxItemSchema = z.object({
  id: z.string().regex(/^inb_[a-z0-9]{20}$/),
  gate: z.enum(["quote", "monthly_cap", "day_cap", "brief_change", "alert", "capability_request"]),
  detail: z.record(z.string().max(40), z.union([z.string().max(80), z.number(), z.boolean(), z.null()])),
  actions: z.array(z.enum(["approve", "decline", "raise_limit", "wait", "acknowledge", "dismiss"])).max(4),
  status: z.enum(["open", "approved", "declined", "expired", "cancelled"]),
  runKind: z.string().max(80), runId: z.string().max(200),
  createdAt: isoDate, expiresAt: isoDate, decidedAt: isoDate.optional(),
  decidedBy: z.enum(["you", "someone_else", "wisentry"]).optional(),
  cost: z.object({ estimateUsd: z.number().nonnegative().nullable(), dayLeftUsd: z.number().nonnegative().nullable() }).strict().optional(),
  outcome: z.enum(["seen", "not_planned", "added"]).optional(),
});
export const InboxListSchema = z.object({ items: z.array(InboxItemSchema) });
/** The answer to `POST /api/inbox/:id/decide`. */
export const InboxDecisionSchema = z.object({ status: z.enum(["approved", "declined"]) });

/** Waiting for a decision. Drives the sidebar badge. */
export const openInboxCount = (items: readonly InboxItem[]): number => items.filter((i) => i.status === "open").length;

/** Illustrative rows: the numbers are not a real quote or limit. */
export const SAMPLE_INBOX: InboxList & { sample: true } = {
  sample: true,
  items: [
    {
      id: "inb_sample0000000000000a", gate: "quote", detail: { calls: 6, usd: 0.04 }, actions: ["approve", "decline"], status: "open",
      cost: { estimateUsd: 0.04, dayLeftUsd: 0.75 }, runKind: "insight_explore", runId: "run_sample_a", createdAt: "2026-11-17T07:00:00.000Z", expiresAt: "2026-11-24T07:00:00.000Z",
    },
    {
      id: "inb_sample0000000000000b", gate: "alert", detail: { rule: "visibility_drop", before: 42, after: 38 }, actions: ["acknowledge", "dismiss"], status: "open",
      runKind: "monitor_alert", runId: "run_sample_b", createdAt: "2026-11-17T08:00:00.000Z", expiresAt: "2026-11-24T08:00:00.000Z",
    },
  ],
};
