import { z } from "zod";
import { CROSS_PROJECT_MIN, MISS_REASONS, MissInputSchema } from "../capability/schema";
import { GapTopic, GapTypeStandIn } from "../chat/context";

/**
 * P4: a step that must wait for a person suspends with `{gate, detail, resume}`. The same three fields are one row of the inbox.
 * `detail` holds ids and numbers only (a quote, a limit, a run id), never text from a post, a page or a founder.
 */
export const GATES = ["quote", "monthly_cap", "brief_change", "alert", "day_cap", "capability_request"] as const;
export const ACTIONS = ["approve", "decline", "raise_limit", "wait", "acknowledge", "dismiss"] as const;
export const Gate = z.enum(GATES);
export const Action = z.enum(ACTIONS);
export const Detail = z.record(z.string().max(40), z.union([z.string().max(80), z.number(), z.boolean(), z.null()]));
export const Resume = z.object({
  /** `workflow`: a Mastra run suspended at a step; `limit`: raising the project's monthly limit, or today's limit for a `day_cap` item; `none`: nothing to continue (the decision is only recorded). */
  kind: z.enum(["workflow", "limit", "none"]),
  workflowId: z.string().max(80).optional(),
  runId: z.string().max(200).optional(),
  stepId: z.string().max(80).optional(),
  actions: z.array(Action).min(1).max(4),
});
/**
 * Q3b (#265, arch F2): a capability_request's detail is closed: these five keys, each an id or an enum, nothing else. The 0052 CHECK
 * holds the same rule in SQL. Other gates keep the open Detail.
 */
export const CAPABILITY_DETAIL_KEYS = ["topic_id", "gap_type", "widget_group", "closest_widget_id", "reason"] as const;
export const CapabilityDetail = z.strictObject({
  topic_id: GapTopic,
  gap_type: GapTypeStandIn,
  widget_group: MissInputSchema.shape.widgetGroup,
  closest_widget_id: MissInputSchema.shape.closestWidgetId,
  reason: z.enum(MISS_REASONS),
});
export const GatePayload = z.object({ gate: Gate, detail: Detail, resume: Resume }).superRefine((v, ctx) => {
  if (v.gate === "capability_request" && !CapabilityDetail.safeParse(v.detail).success)
    ctx.addIssue({ code: "custom", path: ["detail"], message: "capability_request detail is not the closed shape" });
});
export type GatePayload = z.infer<typeof GatePayload>;
export type ActionId = z.infer<typeof Action>;
export type InboxStatus = "open" | "approved" | "declined" | "expired" | "cancelled";
/**
 * Q3 (#265): what the team did with a capability_request, set by Wisentry only and never text. `seen` keeps the item open (the founder
 * can still withdraw it); `not_planned` closes it as cancelled, so the founder may ask again; `added` closes it as approved.
 */
export const CAPABILITY_OUTCOMES = ["seen", "not_planned", "added"] as const;
export type CapabilityOutcome = (typeof CAPABILITY_OUTCOMES)[number];
export type InboxItem = GatePayload & {
  id: string; projectId: string; status: InboxStatus; runKind: string; runId: string; createdAt: Date; expiresAt: Date; decidedAt?: Date; decidedBy?: string;
  outcome?: CapabilityOutcome; outcomeAt?: Date;
};

const suffix = () => { const a = "abcdefghijklmnopqrstuvwxyz0123456789"; let s = ""; for (let i = 0; i < 20; i++) s += a[Math.floor(Math.random() * a.length)]; return s; };
export const newInboxId = (): string => `inb_${suffix()}`;
export const INBOX_ID = /^inb_[a-z0-9]{20}$/;
/** An open item that nobody decides is closed after this long (and the run it waits for is cancelled). */
export const ITEM_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Q3: gates the reaper never expires. A request to the team waits for no run; only the founder (withdraw) or an outcome closes it. */
export const NO_EXPIRY_GATES: ReadonlySet<GatePayload["gate"]> = new Set(["capability_request"]);
/** True when the item is past its time. Always false for a NO_EXPIRY_GATES item. */
export const isPastTime = (i: Pick<InboxItem, "gate" | "expiresAt">, now: Date): boolean =>
  !NO_EXPIRY_GATES.has(i.gate) && i.expiresAt.getTime() <= now.getTime();
/** Q3b (#265, arch F3): an outcome write is refused unless at least this many distinct, non-internal owners share the bucket. */
export const OUTCOME_MIN_OWNERS = CROSS_PROJECT_MIN;
/** Q3b (#265, arch F4): only items made before 00:00 UTC of the call's day count or change, so a same-day request reveals nothing. */
export const outcomeCutoff = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
