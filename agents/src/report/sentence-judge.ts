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
export type OneVerdict = { result: "supported" | "partial" | "unsupported" | "unchecked"; usage: { inputTokens: number; outputTokens: number } };

/** One sentence read against the quotes of the claims it cites. Fails closed: no stored evidence, a refusal or a failed call is "unchecked". `judge` is already budgeted. */
export async function judgeOne(
  deps: { judge: Judge; ledger: LedgerStore; signal?: AbortSignal }, projectId: string, text: string, claimIds: string[], pool: GatheredClaim[],
): Promise<OneVerdict> {
  const none = { inputTokens: 0, outputTokens: 0 };
  const byId = new Map(pool.map((c) => [c.claimId, c]));
  const evidenceIds = [...new Set(claimIds.flatMap((id) => byId.get(id)?.evidenceIds ?? []))].slice(0, 20);
  const records = evidenceIds.length ? [...(await deps.ledger.getEvidence(projectId, evidenceIds)).values()] : [];
  if (records.length === 0) return { result: "unchecked", usage: none };
  const r = await deps.judge({ text, claimType: "fact", evidenceIds: records.map((e) => e.id), strength: "moderate", kind: "observed" }, records, { signal: deps.signal });
  if (r.kind !== "verdict") return { result: "unchecked", usage: r.usage ?? none };
  return { result: r.verdict, usage: r.usage };
}

export async function judgeSentences(
  deps: { judge: Judge; ledger: LedgerStore; budget: Budget; signal?: AbortSignal }, projectId: string, section: SectionResult, pool: GatheredClaim[],
): Promise<SectionResult> {
  if (section.status !== "ready" || section.sentences.length === 0) return section;
  const judge = budgetedJudge(deps.judge, deps.budget);
  const dropped = { ...section.dropped };
  const bump = (k: string) => { dropped[k] = (dropped[k] ?? 0) + 1; };
  const usage = { ...section.usage };
  const kept = [];
  for (const s of section.sentences) {
    const r = await judgeOne({ judge, ledger: deps.ledger, signal: deps.signal }, projectId, s.text, s.claimIds, pool);
    usage.inputTokens += r.usage.inputTokens; usage.outputTokens += r.usage.outputTokens;
    if (r.result === "supported") kept.push(s);
    else bump(r.result === "partial" ? "sentence_partial" : r.result === "unsupported" ? "sentence_unsupported" : "sentence_unchecked");
  }
  if (kept.length === 0) return SectionResultSchema.parse({ ...section, status: "gap", sentences: [], facts: [], gaps: [...section.gaps, { reason: "insufficient_evidence" }], dropped, usage });
  return SectionResultSchema.parse({ ...section, sentences: kept, dropped, usage });
}
