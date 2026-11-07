import { scanForInjection } from "../brief/injection";
import type { LedgerStore } from "../ledger/store";
import type { Budget } from "../listener/budget";
import { searchEvidenceFor, type InsightReadDeps } from "./search";
import type { InsightMode } from "./schema";

/**
 * Which evidence rows a mode reads. Always bounded by the mode's item cap, always this project's, always newest-or-most-relevant first.
 * Rows whose stored quote trips the injection scan are left out here, so they never reach a labeller, a quote miner or a mode prompt.
 */
export const OBJECTION_QUERY = "reasons people hesitate, complain, give up or switch away";
const KINDS = ["observed", "inferred"] as const;

export async function safeIds(ledger: Pick<LedgerStore, "getEvidence">, projectId: string, ids: string[]): Promise<{ ids: string[]; withheld: number }> {
  const out: string[] = [];
  let withheld = 0;
  for (let i = 0; i < ids.length; i += 200) {
    const rows = await ledger.getEvidence(projectId, ids.slice(i, i + 200));
    for (const id of ids.slice(i, i + 200)) {
      const e = rows.get(id);
      if (!e) continue; // not in this project
      if (scanForInjection(e.quote).length > 0) withheld++; else out.push(id);
    }
  }
  return { ids: out, withheld };
}

export async function gatherCandidates(
  deps: InsightReadDeps, projectId: string, mode: InsightMode, itemCap: number, budget: Budget,
): Promise<{ ids: string[]; withheld: number; semantic: boolean; note?: string }> {
  const read = { ...deps, budget };
  let raw: string[] = [];
  let semantic = false;
  let note: string | undefined;
  if (mode === "objections") {
    const sig = await deps.listener.signals(projectId, { labels: ["complaint", "switching"], fitOnly: true, withEvidence: true, limit: Math.min(itemCap, 200) });
    raw = sig.flatMap((s) => (s.evidenceId ? [s.evidenceId] : []));
    if (deps.embedder) {
      const r = await searchEvidenceFor(read, projectId, { query: OBJECTION_QUERY, kinds: [...KINDS], k: Math.min(Math.ceil(itemCap / 2), 150) });
      semantic = r.semantic;
      note = r.note;
      raw.push(...r.items.map((i) => i.id));
    }
  } else {
    const r = await searchEvidenceFor(read, projectId, { kinds: [...KINDS], k: Math.min(itemCap, 150) });
    raw = r.items.map((i) => i.id);
  }
  const unique = [...new Set(raw)].slice(0, itemCap);
  const safe = await safeIds(deps.ledger, projectId, unique);
  return { ids: safe.ids, withheld: safe.withheld, semantic, ...(note ? { note } : {}) };
}
