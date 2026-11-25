import { z } from "zod";
import { CLAIM_ID_RE, ClaimSchema, ClaimType } from "../ledger/schema";
import { InsightAnswerSchema, MAX_DRAFT_CLAIMS } from "../insights/schema";

/**
 * Contracts for the founder chat's honest-gap answer (founder chat step 5). A gap is a topic id, never prose:
 * the Verifier's reason text, caveats and judge notes never become a gap.
 */

/** What a "not known yet" gap is about. Step 7's request_capability takes the same ids. */
export const GAP_TOPICS = [...ClaimType.options, "why", "revenue", "traffic", "other"] as const;
export const GapTopic = z.enum(GAP_TOPICS);
export type GapTopic = z.infer<typeof GapTopic>;

export const MAX_ANSWER_GAPS = 12;
export const MAX_DRAFT_GAPS = 6;

export const AnswerGapSchema = z.strictObject({
  kind: z.literal("not_known_yet"),
  topicId: GapTopic,
  claimId: z.string().regex(CLAIM_ID_RE).optional(),
});
export type AnswerGap = z.infer<typeof AnswerGapSchema>;

/** Why the answer was not drafted at all: the search gave too little to stand on. */
export const AbstainReason = z.enum(["not_semantic", "too_few_rows", "no_embedder"]);
export type AbstainReason = z.infer<typeof AbstainReason>;

export const CoverageSchema = z.strictObject({
  drafted: z.number().int().min(0),
  kept: z.number().int().min(0),
  dropped: z.number().int().min(0),
  ratio: z.number().min(0).max(1),
});
export type Coverage = z.infer<typeof CoverageSchema>;

/** Only claims the Verifier kept (verified or downgraded) are ever shown. */
const KeptClaim = ClaimSchema.refine((c) => c.status === "verified" || c.status === "downgraded", { message: "only kept claims" });

export const ChatAnswerSchema = z.strictObject({
  claims: z.array(KeptClaim).max(MAX_DRAFT_CLAIMS),
  gaps: z.array(AnswerGapSchema).max(MAX_ANSWER_GAPS),
  abstained: AbstainReason.optional(),
  coverage: CoverageSchema,
});
export type ChatAnswer = z.infer<typeof ChatAnswerSchema>;

/** The draft: the insight answer plus topics the model says it cannot back. Topics are ids only. */
export const ChatDraftSchema = InsightAnswerSchema.extend({
  gaps: z.array(z.strictObject({ topicId: GapTopic })).max(MAX_DRAFT_GAPS),
}).strict();
export type ChatDraft = z.infer<typeof ChatDraftSchema>;
