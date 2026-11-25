/**
 * Studio settings (UI10): memory items and usage counts, labelled SAMPLE data. Usage is counts only, never money.
 * The sample memory text below is illustrative, not a real founder decision.
 * H13: in dev, "What Wisentry remembers" reads the decision log (GET /api/studio/memory, H12) instead; see DecisionLogSchema.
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

/*
 * H13 (ADR #158 D5 step 1): the decision log as the H12 route returns it (agents/src/studio/memory.ts; the packages share no code).
 * Strict, so a stray field (detail, content, a name) fails the whole body. A row holds ids, enums and times only, and the page shows
 * fixed labels for the enums: no text from a row is ever rendered. tests/studio-memory-labels.test.ts fails on drift from H12.
 */
export const DECISION_GATES = ["quote", "monthly_cap", "brief_change", "alert", "day_cap", "capability_request"] as const;
export const DECISION_STATUSES = ["approved", "declined", "expired", "cancelled"] as const;
export const DECISION_SECTIONS = ["executive", "audience", "geography", "demand_objections", "experiments", "evidence"] as const;
export const FEEDBACK_REASONS = ["wrong", "unclear", "not_useful", "missing"] as const;
export const BRIEF_CREATORS = ["site", "user", "guide", "inference"] as const;
/** H12 MEMORY_LIMIT: newest decisions in one read. */
export const DECISION_LOG_LIMIT = 50;

const At = z.iso.datetime();
export const DecisionRowSchema = z.discriminatedUnion("source", [
  z.strictObject({
    source: z.literal("inbox"), id: z.string().regex(/^inb_[a-z0-9]{20}$/), at: At, gate: z.enum(DECISION_GATES), status: z.enum(DECISION_STATUSES),
  }),
  z.strictObject({
    source: z.literal("report_feedback"), id: z.string().regex(/^[1-9][0-9]{0,18}$/), at: At, reportId: z.string().regex(/^rpt_[a-z0-9]{20}$/),
    sectionId: z.enum(DECISION_SECTIONS), value: z.enum(["up", "down"]), reason: z.enum(FEEDBACK_REASONS).nullable(),
  }),
  z.strictObject({
    source: z.literal("brief"), id: z.string().regex(/^[1-9][0-9]{0,18}$/), at: At, version: z.number().int().min(1), createdBy: z.enum(BRIEF_CREATORS),
  }),
]);
export type DecisionRow = z.infer<typeof DecisionRowSchema>;
export const DecisionLogSchema = z.strictObject({ rows: z.array(DecisionRowSchema).max(DECISION_LOG_LIMIT) });

type Gate = (typeof DECISION_GATES)[number];
type Status = (typeof DECISION_STATUSES)[number];
export const DECISION_SOURCE_LABEL: Record<DecisionRow["source"], string> = { inbox: "Inbox", report_feedback: "Report", brief: "Brief" };
/** Approve, raise limit and acknowledge are recorded as approved; decline, wait and dismiss as declined (agents/src/inbox/service.ts). */
export const INBOX_DECISION_LABEL: Record<Gate, Record<Status, string>> = {
  quote: { approved: "Approved a quote", declined: "Declined a quote", expired: "Let a quote expire", cancelled: "A quote was cancelled" },
  monthly_cap: {
    approved: "Raised the monthly limit", declined: "Waited for next month's limit",
    expired: "Let a monthly limit request expire", cancelled: "A monthly limit request was cancelled",
  },
  day_cap: {
    approved: "Raised today's limit", declined: "Waited for the daily limit to reset",
    expired: "Let a daily limit request expire", cancelled: "A daily limit request was cancelled",
  },
  brief_change: { approved: "Approved a Brief change", declined: "Declined a Brief change", expired: "Let a Brief change expire", cancelled: "A Brief change was cancelled" },
  alert: { approved: "Acknowledged an alert", declined: "Dismissed an alert", expired: "Let an alert expire", cancelled: "An alert was cancelled" },
  capability_request: {
    approved: "The team took up a request", declined: "Withdrew a request to the team",
    // Q3 (#265): requests no longer expire (only rows from before Q3 can be expired), and cancelled means the team did not plan it.
    expired: "A request to the team was closed", cancelled: "The team has not planned a request for now",
  },
};
export const SECTION_LABEL: Record<(typeof DECISION_SECTIONS)[number], string> = {
  executive: "Summary", audience: "Audience", geography: "Geography", demand_objections: "Demand and objections", experiments: "Experiments", evidence: "Evidence",
};
export const FEEDBACK_REASON_LABEL: Record<(typeof FEEDBACK_REASONS)[number], string> = {
  wrong: "Marked a report section wrong", unclear: "Marked a report section unclear", not_useful: "Marked a report section not useful",
  missing: "Said a report section is missing something",
};
const FEEDBACK_UP = "Marked a report section useful";
const FEEDBACK_DOWN = "Marked a report section not helpful";
export const BRIEF_CREATOR_LABEL: Record<(typeof BRIEF_CREATORS)[number], string> = {
  site: "Drafted the Brief from your site", user: "You edited the Brief", guide: "Saved the Brief during onboarding", inference: "Wisentry updated the Brief",
};

/** The words shown for one decision: fixed labels, plus the section name or the Brief version number. Never an id. */
export function decisionText(r: DecisionRow): { label: string; detail?: string } {
  if (r.source === "inbox") return { label: INBOX_DECISION_LABEL[r.gate][r.status] };
  if (r.source === "brief") return { label: BRIEF_CREATOR_LABEL[r.createdBy], detail: `Brief version ${r.version}` };
  const label = r.value === "up" ? FEEDBACK_UP : r.reason ? FEEDBACK_REASON_LABEL[r.reason] : FEEDBACK_DOWN;
  return { label, detail: `Section: ${SECTION_LABEL[r.sectionId]}` };
}
