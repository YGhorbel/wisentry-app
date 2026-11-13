import { z } from "zod";
import { DraftClaimSchema, type Confidence } from "../../insights/schema";
import { randomSuffix } from "../../listener/post";
import type { CitationCategory } from "../citations";

/** V3-d: opportunities. What the writer may return, and what a shipped opportunity looks like. */
export const OPP_ID_RE = /^opp_[a-z0-9]{20}$/;
export const newOpportunityId = (): string => `opp_${randomSuffix()}`;

export const OPPORTUNITY_CATEGORIES = ["Creation", "Existing content", "Outreach"] as const;
export type OpportunityCategory = (typeof OPPORTUNITY_CATEGORIES)[number];
export const MAX_DRAFT_OPPORTUNITIES = 8;

/**
 * One suggestion: a domain from the gap list, what kind of work it is, a short imperative title, and the claim (the observed fact) behind it.
 * Unknown keys are dropped, not rejected: a writer that adds a harmless extra field (the first real evals) must not lose the whole answer.
 * Every field we use is still checked, and the claim is rebuilt from the known fields only.
 */
export const OpportunityDraftSchema = z.object({
  domain: z.string().max(100),
  category: z.enum(OPPORTUNITY_CATEGORIES),
  title: z.string().min(1).max(140),
  claim: z.object(DraftClaimSchema.shape),
});
export type OpportunityDraft = z.infer<typeof OpportunityDraftSchema>;
export const OpportunityAnswerSchema = z.object({ opportunities: z.array(OpportunityDraftSchema).max(MAX_DRAFT_OPPORTUNITIES) });
export type OpportunityAnswer = z.infer<typeof OpportunityAnswerSchema>;

/**
 * A shipped opportunity. `title` and `category` are the writer's recommendation (not checked as a fact). `claimId` points at the verified claim that
 * states the fact behind it. Every number (`gapAnswers`, `brandAnswers`, ...) is counted in code, never written by the model.
 */
export type Opportunity = {
  id: string; projectId: string; runId: string; domain: string; domainCategory: CitationCategory; category: OpportunityCategory; title: string;
  claimId: string; confidence: Confidence; gapAnswers: number; brandAnswers: number; competitors: string[]; prompts: string[];
};
