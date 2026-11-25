import type { DraftClaim } from "../insights/schema";
import { MAX_DRAFT_CLAIMS } from "../insights/schema";
import type { Claim, ClaimType } from "../ledger/schema";
import type { VerifyOutput } from "../ledger/verify";
import { MAX_ANSWER_GAPS, type AbstainReason, type AnswerGap, type ChatAnswer, type ChatDraft, type GapTopic } from "./schema";

const isKept = (c: Claim): boolean => c.status === "verified" || c.status === "downgraded";

/** Unique topics in first-seen order, capped, as gaps. No topic at all becomes one `other` gap: an empty answer still says so. */
function gapsOf(topics: GapTopic[]): AnswerGap[] {
  const uniq = [...new Set(topics)].slice(0, MAX_ANSWER_GAPS);
  return (uniq.length ? uniq : (["other"] as GapTopic[])).map((topicId) => ({ kind: "not_known_yet", topicId }));
}

/**
 * Pure. Keeps the claims the Verifier kept (verified or downgraded). Every other claim, every claim screened out before the Verifier
 * (`screened`, e.g. one citing an id the search never returned) and every draft gap becomes a topic gap. Only the claim type survives,
 * through `topicOf`: the Verifier's reason strings, a rejected claim's text and its judge note are dropped here.
 * `draft.claims` must be the claims sent to the Verifier, in order, so an invalid claim's index finds its type.
 */
export function honestAnswer(
  draft: ChatDraft,
  verified: VerifyOutput,
  topicOf: (claimType: ClaimType) => GapTopic = (t) => t,
  screened: DraftClaim[] = [],
): ChatAnswer {
  const kept = verified.claims.filter(isKept).slice(0, MAX_DRAFT_CLAIMS);
  const topics: GapTopic[] = [];
  for (const c of verified.claims) if (!isKept(c)) topics.push(topicOf(c.claimType));
  for (const g of verified.gaps) {
    if (g.claimId !== undefined || g.index === undefined) continue; // a claim gap is already counted from its claim
    const t = draft.claims[g.index]?.claimType;
    topics.push(t ? topicOf(t) : "other");
  }
  for (const c of screened) topics.push(topicOf(c.claimType));
  for (const g of draft.gaps) topics.push(g.topicId);

  const drafted = draft.claims.length + screened.length;
  const answer: ChatAnswer = {
    claims: kept,
    gaps: kept.length && !topics.length ? [] : gapsOf(topics),
    coverage: { drafted, kept: kept.length, dropped: drafted - kept.length, ratio: drafted ? kept.length / drafted : 0 },
  };
  return answer;
}

/** The answer when the search gave too little to draft on: no claims, zero coverage, the reason, and one gap per topic asked about. */
export function abstainAnswer(reason: AbstainReason, topics: GapTopic[]): ChatAnswer {
  return { claims: [], gaps: gapsOf(topics), abstained: reason, coverage: { drafted: 0, kept: 0, dropped: 0, ratio: 0 } };
}
