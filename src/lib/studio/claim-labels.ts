/**
 * P5 claim labels (#182, founder-approved 2026-11-19). Two separate axes:
 * - evidence type: every claim gets one of Observed, Inferred or Hypothesis, derived from the ledger `kind`
 *   (`agents/src/ledger/schema.ts`) and whether any evidence backs it;
 * - verdict: only the AI claims check adds one (Supported, Contradicted or Unverified), the `label` it already returns.
 * AI-claim rows carry both. Labels are always shown as words, never colour alone (`components/studio/ClaimLabel.tsx`).
 */
export const EVIDENCE_TYPES = ["observed", "inferred", "hypothesis"] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];
export const VERDICTS = ["supported", "contradicted", "unverified"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const EVIDENCE_LABEL: Record<EvidenceType, string> = { observed: "Observed", inferred: "Inferred", hypothesis: "Hypothesis" };
export const EVIDENCE_MEANING: Record<EvidenceType, string> = {
  observed: "Seen in a source. The link shows where.",
  inferred: "Wisentry's reading of observed sources.",
  hypothesis: "A guess to test. Not seen in sources.",
};
export const VERDICT_LABEL: Record<Verdict, string> = { supported: "Supported", contradicted: "Contradicted", unverified: "Unverified" };
export const VERDICT_MEANING: Record<Verdict, string> = {
  supported: "The claim matches your facts.",
  contradicted: "The claim contradicts your facts.",
  unverified: "Not settled: no facts to check against, not checked yet, or the check could not tell.",
};

const FROM_KIND: Record<string, EvidenceType> = { observed: "observed", inferred: "inferred", hypothesised: "hypothesis" };

/**
 * A ledger claim's evidence type. A claim with no evidence is never Observed or Inferred (design 4.3 data rule), and a kind this build
 * does not know reads as the weakest type, so a label never overstates.
 */
export function evidenceType(claim: { kind: string; evidenceCount: number }): EvidenceType {
  if (claim.evidenceCount <= 0) return "hypothesis";
  return Object.hasOwn(FROM_KIND, claim.kind) ? FROM_KIND[claim.kind]! : "hypothesis";
}

/**
 * An AI-claim row is a quote from a stored engine answer, so it is Observed, as the ledger admits every answer quote
 * (`agents/src/visibility/opportunities/pack.ts`). Its verdict is the claims check's own label.
 */
export function aiClaimLabels(row: { label: Verdict }): { evidence: "observed"; verdict: Verdict } {
  return { evidence: "observed", verdict: row.label };
}
