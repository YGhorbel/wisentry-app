import type { Brief } from "../brief/schema";
import { scanForInjection } from "../brief/injection";
import { logFailure } from "../brief/log";
import type { Embedder } from "../ledger/embed";
import type { Kind } from "../ledger/schema";
import type { LedgerStore } from "../ledger/store";
import type { Budget } from "../listener/budget";
import type { ListenerStore } from "../listener/store";
import { clip, defang } from "./prompt";

/** What the insight read tools and the workflows need. Everything is injected; every read is scoped by the project id passed in. */
export type InsightReadDeps = {
  ledger: LedgerStore;
  listener: Pick<ListenerStore, "signals">;
  briefs: { latest(projectId: string): Promise<Brief | null> };
  embedder?: Embedder;
  budget: Budget;
};

export type EvidenceItem = { id: string; quote: string; language?: string; publishedAt?: string; kind: Kind; score?: number };
export type SearchNote = "no_embedder" | "embed_refused" | "embed_failed";
export type SearchResult = { items: EvidenceItem[]; semantic: boolean; withheld: number; note?: SearchNote };
export type SearchQuery = { query?: string; language?: string; from?: string; to?: string; kinds?: Kind[]; k: number };

export const QUOTE_CHARS = 280;
export const WITHHELD = "[withheld]";

/**
 * Evidence by filters, plus meaning when a query and an embedder exist. A query embed is quoted against the run budget first.
 * Missing embedder, a refused quote or a failed embed fall back to filters and say why in `note` (never silently).
 * A stored quote that trips the injection scan is replaced by "[withheld]" and counted; the model never sees it.
 */
export async function searchEvidenceFor(deps: InsightReadDeps, projectId: string, q: SearchQuery): Promise<SearchResult> {
  let vector: number[] | undefined;
  let note: SearchNote | undefined;
  const query = q.query?.trim();
  if (query) {
    if (!deps.embedder) note = "no_embedder";
    else if (!deps.budget.quote("embed", { n: 1 })) note = "embed_refused";
    else {
      try {
        const v = (await deps.embedder([query], "query"))[0];
        deps.budget.spend("embed", { n: 1 });
        vector = v;
      } catch (e) {
        logFailure("insights.search.embed", e);
        note = "embed_failed";
      }
    }
  }
  // The query vector's space goes with it: the store compares it only with rows stored by the same embedder.
  const space = vector ? deps.embedder?.space : undefined;
  const hits = await deps.ledger.searchEvidence(projectId, { vector, space, k: q.k, language: q.language, from: q.from, to: q.to, kinds: q.kinds });
  const rows = await deps.ledger.getEvidence(projectId, hits.map((h) => h.id));
  const items: EvidenceItem[] = [];
  let withheld = 0;
  for (const h of hits) {
    const e = rows.get(h.id);
    if (!e) continue;
    const quote = clip(defang(e.quote), QUOTE_CHARS);
    const bad = scanForInjection(quote).length > 0;
    if (bad) withheld++;
    items.push({ id: e.id, quote: bad ? WITHHELD : quote, language: e.language, publishedAt: e.publishedAt, kind: e.kind, ...(h.score !== undefined ? { score: +h.score.toFixed(3) } : {}) });
  }
  return { items, semantic: vector !== undefined, withheld, ...(note ? { note } : {}) };
}
