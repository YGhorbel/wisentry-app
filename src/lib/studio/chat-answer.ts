/**
 * Founder chat step 5: honest-gap answers. The `data-answer` part as the browser accepts it, and the fixed copy for each state.
 * The agents half (`agents/src/answer/schema.ts`) owns the shape; this file mirrors it by hand, and
 * `tests/studio-answer-part.test.tsx` fails on drift against the ledger and, once merged, the answer schema.
 * Strict everywhere, so caveats, judge reasons or any stray field never reach the screen. Gap topics are ids mapped to our own copy.
 * Claim text is model-written: it renders only behind the D8.6 flag (`showClaimText`), as plain text.
 */
import { z } from "zod";

export const CLAIM_TYPES = ["demand", "objection", "segment", "competitor", "fact"] as const;
export const CLAIM_KINDS = ["observed", "inferred", "hypothesised"] as const;
export const CLAIM_STRENGTHS = ["strong", "moderate", "weak"] as const;
/** Only claims the Verifier kept reach the chat: rejected and unverified ones become gaps. */
export const ANSWER_CLAIM_STATUSES = ["verified", "downgraded"] as const;
export const GAP_TOPICS = [...CLAIM_TYPES, "why", "revenue", "traffic", "other"] as const;
export const ABSTAIN_REASONS = ["not_semantic", "too_few_rows", "no_embedder"] as const;

export const MAX_ANSWER_CLAIMS = 12;
export const MAX_ANSWER_EVIDENCE = 40;
export const MAX_ANSWER_GAPS = 12;
export const MAX_EVIDENCE_PER_CLAIM = 20;
export const MAX_CLAIM_CHARS = 600;
const MAX_QUOTE_CHARS = 280;

export type ClaimType = (typeof CLAIM_TYPES)[number];
export type GapTopic = (typeof GAP_TOPICS)[number];
export type AbstainReason = (typeof ABSTAIN_REASONS)[number];

const EvidenceId = z.string().regex(/^ev_[a-z0-9]{20}$/);
const ClaimId = z.string().regex(/^clm_[a-z0-9]{20}$/);
const count = z.number().int().min(0).max(1000);

export const AnswerEvidenceSchema = z.strictObject({
  id: EvidenceId,
  quote: z.string().min(1).max(MAX_QUOTE_CHARS),
  source: z.string().min(1).max(80),
  date: z.string().max(40).optional(),
  href: z.string().max(2048).optional(),
});
export const AnswerClaimSchema = z.strictObject({
  id: ClaimId,
  type: z.enum(CLAIM_TYPES),
  kind: z.enum(CLAIM_KINDS),
  strength: z.enum(CLAIM_STRENGTHS),
  status: z.enum(ANSWER_CLAIM_STATUSES),
  evidenceIds: z.array(EvidenceId).min(1).max(MAX_EVIDENCE_PER_CLAIM),
  text: z.string().trim().min(1).max(MAX_CLAIM_CHARS),
});
export const AnswerGapSchema = z.strictObject({ kind: z.literal("not_known_yet"), topicId: z.enum(GAP_TOPICS), claimId: ClaimId.optional() });
export const CoverageSchema = z.strictObject({ drafted: count, kept: count, dropped: count, ratio: z.number().min(0).max(1) });
export const AnswerDataSchema = z.strictObject({
  claims: z.array(AnswerClaimSchema).max(MAX_ANSWER_CLAIMS),
  evidence: z.array(AnswerEvidenceSchema).max(MAX_ANSWER_EVIDENCE),
  gaps: z.array(AnswerGapSchema).max(MAX_ANSWER_GAPS),
  abstained: z.enum(ABSTAIN_REASONS).optional(),
  coverage: CoverageSchema,
});
export const ChatAnswerPartSchema = z.strictObject({ type: z.literal("data-answer"), id: z.string().max(200).optional(), data: AnswerDataSchema });

export type AnswerEvidence = z.infer<typeof AnswerEvidenceSchema>;
export type AnswerClaim = z.infer<typeof AnswerClaimSchema>;
export type AnswerGap = z.infer<typeof AnswerGapSchema>;
export type AnswerData = z.infer<typeof AnswerDataSchema>;

/** The streamed progress steps. Only the step id crosses the wire; the line shown is ours. */
export const PROGRESS_STEPS = ["search", "draft", "verify"] as const;
export type AnswerProgressStep = (typeof PROGRESS_STEPS)[number];
export const ChatAnswerProgressPartSchema = z.strictObject({
  type: z.literal("data-answer-progress"),
  id: z.string().max(200).optional(),
  data: z.strictObject({ step: z.enum(PROGRESS_STEPS) }),
});

export type AnswerView = "answered" | "partial" | "abstained";

/** Abstained when the agents half says so or nothing passed; partial when anything is named as not known yet. */
export function answerViewOf(d: { claims: readonly unknown[]; gaps: readonly unknown[]; abstained?: string }): AnswerView {
  if (d.abstained !== undefined || d.claims.length === 0) return "abstained";
  return d.gaps.length > 0 ? "partial" : "answered";
}

/** The D8.6 flag (#158): model-written claim text stays hidden until the founder rules on it. Read at render time, default off. */
export const CLAIM_TEXT_FLAG = "NEXT_PUBLIC_FC_SHOW_CLAIM_TEXT";
export const showClaimText = (): boolean => process.env.NEXT_PUBLIC_FC_SHOW_CLAIM_TEXT === "1";

export const CLAIM_TYPE_LABELS: Record<ClaimType, string> = {
  demand: "Demand",
  objection: "Objection",
  segment: "Segment",
  competitor: "Competitor",
  fact: "Fact",
};

/** The fixed line shown in place of a claim's text while the D8.6 flag is off. */
export const claimLine = (c: Pick<AnswerClaim, "type" | "status">): string =>
  c.status === "downgraded"
    ? `${CLAIM_TYPE_LABELS[c.type]}, checked against its sources and held as weaker.`
    : `${CLAIM_TYPE_LABELS[c.type]}, checked against its sources.`;

export const GAP_TOPIC_LABELS: Record<GapTopic, string> = {
  demand: "What people want",
  objection: "What holds people back",
  segment: "Who your customers are",
  competitor: "Who you compete with",
  fact: "Facts about your market",
  why: "Why AI answers say this",
  revenue: "Revenue",
  traffic: "Site traffic",
  other: "Other parts of your question",
};

const THIN = { tag: "Not enough evidence", note: "We found too little to say anything yet." };
const UNCONNECTED = { tag: "Not connected", note: "Not connected yet." };
/** The tag and the one-line note per gap topic. */
export const GAP_TOPIC_STATUS: Record<GapTopic, { tag: string; note: string }> = {
  demand: THIN,
  objection: THIN,
  segment: THIN,
  competitor: THIN,
  fact: THIN,
  other: THIN,
  why: { tag: "Waits for a check", note: "Waits for the AI claims check." },
  revenue: UNCONNECTED,
  traffic: UNCONNECTED,
};

export const ABSTAIN_COPY: Record<AbstainReason, string> = {
  too_few_rows: "Your evidence has too little on this so far.",
  not_semantic: "Search by meaning was not available, so nothing was matched.",
  no_embedder: "Search by meaning is not set up yet.",
};
export const ABSTAIN_NO_CLAIMS = "No claim passed the check against its sources.";

export const PROGRESS_COPY: Record<AnswerProgressStep, string> = {
  search: "Reading your evidence ledger",
  draft: "Drafting claims",
  verify: "Checking each claim against its sources…",
};
