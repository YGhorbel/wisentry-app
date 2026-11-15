import { scanForInjection } from "../brief/injection";
import type { EvidenceRecord, SourceDoc } from "./schema";
import type { LedgerStore, NewEvidence } from "./store";

/**
 * P3: the ONE place that decides whether a source and its quotes enter the ledger. The Listener, company enrichment, opportunity evidence and report
 * gap-fill all call it, so a rule added here (a minimum quote length, an injection scan) applies to every writer. It returns what it kept and counts the
 * rest by reason id (never text). By default a store failure propagates (the caller's own handling stays); `tolerant` turns it into a counted skip.
 */
export type AdmitQuote = Omit<NewEvidence, "projectId" | "sourceId">;
export type AdmitInput = {
  projectId: string;
  /** A new source to store (its text is what quotes must be found in), or an existing source id (text read from the ledger unless given). */
  source?: SourceDoc;
  sourceId?: string;
  text?: string;
  quotes: AdmitQuote[];
  minQuoteChars?: number;
  /** Refuse the whole source when its text trips the injection scan. Off by default: callers that already scanned keep their own counters. */
  scanInjection?: boolean;
  tolerant?: boolean;
  /** Called with the stage and the error of a tolerated failure, for the caller's own logging. */
  onError?: (stage: "source" | "evidence", e: unknown) => void;
};
export type AdmitResult = { source?: SourceDoc; sourceId?: string; evidence: Array<{ index: number; record: EvidenceRecord }>; skipped: Record<string, number> };

export async function admitEvidence(ledger: LedgerStore, input: AdmitInput): Promise<AdmitResult> {
  const skipped: Record<string, number> = {};
  const skip = (reason: string, n = 1) => { skipped[reason] = (skipped[reason] ?? 0) + n; };
  const out: AdmitResult = { evidence: [], skipped };
  if ((input.source === undefined) === (input.sourceId === undefined)) throw new Error("admitEvidence needs exactly one of source or sourceId");

  let text = input.text;
  if (input.source) {
    if (input.scanInjection && scanForInjection(input.source.text).length > 0) { skip("injection_blocked", input.quotes.length || 1); return out; }
    try { out.source = await ledger.addSource(input.source); } catch (e) {
      if (!input.tolerant) throw e;
      input.onError?.("source", e); skip("source_failed", input.quotes.length || 1); return out;
    }
    out.sourceId = out.source.id; text = out.source.text;
  } else {
    out.sourceId = input.sourceId;
    if (text === undefined) text = (await ledger.getSources(input.projectId, [input.sourceId!])).get(input.sourceId!)?.text;
    if (text === undefined) { skip("source_failed", input.quotes.length || 1); return out; }
  }

  const min = input.minQuoteChars ?? 1;
  for (const [index, q] of input.quotes.entries()) {
    if (q.quote.length < min) { skip("quote_too_short"); continue; }
    if (!text.includes(q.quote)) { skip("quote_not_in_post"); continue; }
    try {
      out.evidence.push({ index, record: await ledger.addEvidence({ ...q, projectId: input.projectId, sourceId: out.sourceId! }) });
    } catch (e) {
      if (!input.tolerant) throw e;
      input.onError?.("evidence", e); skip("evidence_failed");
    }
  }
  return out;
}
