import type { Brief } from "../brief/schema";
import type { LedgerStore } from "../ledger/store";
import { competitorKey } from "../visibility/competitor-key";
import type { Entity } from "../visibility/types";
import type { Report } from "./schema";

/**
 * The evidence explorer and the competitor dossier (P10): read-only joins over ledger rows. Nothing here is generated text: every field is a stored
 * claim, a stored quote or a count made by code, and every row is project-scoped by the store.
 */
export type ExplorerEvidence = { id: string; quote: string; kind: string; sourceType: string; url?: string; publishedAt?: string; language?: string };
export type ExplorerClaim = {
  claimId: string; text: string; claimType: string; strength: string; kind: string; status: string; caveats: string[];
  sentences: Array<{ sectionId: string; sentenceId: string }>; evidence: ExplorerEvidence[]; sourceCount: number;
};
export type Dossier = { competitor: string; key: string; claims: Array<{ claimId: string; text: string; claimType: string; sourceCount: number }>; evidenceQuotes: number };

export async function buildExplorer(ledger: LedgerStore, projectId: string, report: Report): Promise<ExplorerClaim[]> {
  const cites = new Map<string, Array<{ sectionId: string; sentenceId: string }>>();
  for (const s of report.sections) for (const x of s.sentences) for (const id of x.claimIds) cites.set(id, [...(cites.get(id) ?? []), { sectionId: s.sectionId, sentenceId: x.id }]);
  // An experiment cites its basis claims and its audience claim; the basis sentence id stands for it, like a sentence does.
  for (const s of report.sections) for (const e of s.experiments ?? []) for (const id of e.claimIds) cites.set(id, [...(cites.get(id) ?? []), { sectionId: s.sectionId, sentenceId: e.hypothesis.basis.id }]);
  if (cites.size === 0) return [];
  const runs = [...new Set([...report.insightRunIds, report.id])];
  const claims = (await Promise.all(runs.map((r) => ledger.getClaims(projectId, r)))).flat().filter((c) => cites.has(c.id));
  const out: ExplorerClaim[] = [];
  for (const c of claims) {
    const ev = await ledger.getEvidence(projectId, c.evidenceIds);
    const sources = await ledger.getSources(projectId, [...new Set([...ev.values()].map((e) => e.sourceId))]);
    out.push({
      claimId: c.id, text: c.text, claimType: c.claimType, strength: c.strength, kind: c.kind, status: c.status, caveats: c.caveats, sentences: cites.get(c.id) ?? [],
      evidence: c.evidenceIds.flatMap((id) => {
        const e = ev.get(id), s = e && sources.get(e.sourceId);
        if (!e || !s) return [];
        return [{ id: e.id, quote: e.quote, kind: e.kind, sourceType: s.sourceType, ...(s.sourceType !== "answer" ? { url: s.url } : {}), ...(e.publishedAt ? { publishedAt: e.publishedAt } : {}), ...(e.language ? { language: e.language } : {}) }];
      }),
      sourceCount: sources.size,
    });
  }
  return out.sort((a, b) => a.claimId.localeCompare(b.claimId));
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function competitorNames(brief: Brief | null | undefined): string[] {
  const f = brief?.competitors;
  if (!f || f.status === "missing" || !Array.isArray(f.value)) return [];
  return [...new Set(f.value.map((n) => n.trim()).filter(Boolean))].slice(0, 10);
}

/** Per Brief competitor: the report's claims that name it, and how many quotes stand behind them. */
export function buildDossier(brief: Brief | null | undefined, claims: ExplorerClaim[], entities?: Entity[]): Dossier[] {
  // The key is the stored entity's when the Brief name matches one (case-insensitive), so a competitor the user added with a domain keeps that key.
  const keyOf = (name: string): string => entities?.find((e) => e.name.trim().toLowerCase() === name.toLowerCase())?.entityKey ?? competitorKey(name);
  return competitorNames(brief).map((name) => {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${esc(name)}($|[^\\p{L}\\p{N}])`, "iu");
    const own = claims.filter((c) => re.test(c.text));
    return { competitor: name, key: keyOf(name), claims: own.map((c) => ({ claimId: c.claimId, text: c.text, claimType: c.claimType, sourceCount: c.sourceCount })), evidenceQuotes: new Set(own.flatMap((c) => c.evidence.map((e) => e.id))).size };
  });
}
