import { budgetedJudge } from "../insights/budget-guard";
import type { Judge } from "../ledger/judge";
import type { LedgerStore } from "../ledger/store";
import type { Budget } from "../listener/budget";
import type { GatheredClaim } from "./gather";
import { SectionResultSchema, type SectionResult } from "./schema";

/**
 * Sentence judge (brick 7, one change after the first live run, 04 item 102). The deterministic check cannot see a paraphrase that changes the meaning, so
 * each sentence that passed it is read once more against the quotes of the claims it cites, by the Verifier's model (a different family from the writer, so the
 * strong tier is still called once per report). Only a `supported` sentence ships. `partial`, `unsupported` and "could not answer" are dropped and counted by
 * reason id (fail closed, as for claims). A section left with no sentences becomes a named gap.
 */
export async function judgeSentences(
  deps: { judge: Judge; ledger: LedgerStore; budget: Budget; signal?: AbortSignal }, projectId: string, section: SectionResult, pool: GatheredClaim[],
): Promise<SectionResult> {
  if (section.status !== "ready" || section.sentences.length === 0) return section;
  const judge = budgetedJudge(deps.judge, deps.budget);
  const byId = new Map(pool.map((c) => [c.claimId, c]));
  const dropped = { ...section.dropped };
  const bump = (k: string) => { dropped[k] = (dropped[k] ?? 0) + 1; };
  const usage = { ...section.usage };
  const kept = [];
  for (const s of section.sentences) {
    const evidenceIds = [...new Set(s.claimIds.flatMap((id) => byId.get(id)?.evidenceIds ?? []))].slice(0, 20);
    const records = evidenceIds.length ? [...(await deps.ledger.getEvidence(projectId, evidenceIds)).values()] : [];
    if (records.length === 0) { bump("sentence_unchecked"); continue; }
    const r = await judge({ text: s.text, claimType: "fact", evidenceIds: records.map((e) => e.id), strength: "moderate", kind: "observed" }, records, { signal: deps.signal });
    if (r.kind !== "verdict") { bump("sentence_unchecked"); if (r.usage) { usage.inputTokens += r.usage.inputTokens; usage.outputTokens += r.usage.outputTokens; } continue; }
    usage.inputTokens += r.usage.inputTokens; usage.outputTokens += r.usage.outputTokens;
    if (r.verdict === "supported") kept.push(s);
    else bump(r.verdict === "partial" ? "sentence_partial" : "sentence_unsupported");
  }
  if (kept.length === 0) return SectionResultSchema.parse({ ...section, status: "gap", sentences: [], facts: [], gaps: [...section.gaps, { reason: "insufficient_evidence" }], dropped, usage });
  return SectionResultSchema.parse({ ...section, sentences: kept, dropped, usage });
}
