import type { InsightType, Gap } from "../insights/schema";
import type { InsightStore } from "../insights/store";
import type { LedgerStore } from "../ledger/store";
import type { Confidence } from "../insights/schema";
import type { ClaimType, Kind, Strength } from "../ledger/schema";
import type { SourceClaim } from "./check";
import type { SectionId } from "./schema";

/**
 * Step 1 of the report: collect the claims the report may use. Only `verified` claims enter (V3-d item 99: a downgraded claim is a gap, not a fact).
 * Rows of another project are absent by construction (every store call is scoped by project id).
 */
export type GatheredClaim = {
  claimId: string; text: string; claimType: ClaimType; strength: Strength; kind: Kind; confidence: Confidence;
  evidenceIds: string[]; quotes: string[]; sourceCount: number; runId: string; themeId?: string;
};
export type WritableSection = Extract<SectionId, "audience" | "demand_objections">;
export type Gathered = { sections: Record<WritableSection, GatheredClaim[]>; gaps: Gap[]; counts: Record<string, number> };

const SECTION_OF: Record<InsightType, WritableSection> = { segment: "audience", objection: "demand_objections", demand: "demand_objections", competitor: "demand_objections" };

export async function gatherVerified(deps: { insights: InsightStore; ledger: LedgerStore }, projectId: string, runIds: string[]): Promise<Gathered> {
  const out: Gathered = { sections: { audience: [], demand_objections: [] }, gaps: [], counts: { runs: 0, verified: 0, partiallySupported: 0, notVerified: 0, runsUnavailable: 0 } };
  const seen = new Set<string>();
  for (const runId of [...new Set(runIds)]) {
    const run = await deps.insights.getRun(projectId, runId);
    if (!run || run.status !== "done") { out.counts.runsUnavailable++; out.gaps.push({ reason: "insight_run_unavailable" }); continue; }
    out.counts.runs++;
    const [insights, claims] = await Promise.all([deps.insights.getInsights(projectId, runId), deps.ledger.getClaims(projectId, runId)]);
    const byId = new Map(claims.map((c) => [c.id, c]));
    for (const ins of insights) {
      if (seen.has(ins.claimId)) continue;
      seen.add(ins.claimId);
      const c = byId.get(ins.claimId);
      if (!c) { out.counts.notVerified++; continue; }
      if (c.status === "downgraded") { out.counts.partiallySupported++; out.gaps.push({ reason: "partially_supported", claimId: c.id, ...(ins.themeId ? { themeId: ins.themeId } : {}) }); continue; }
      if (c.status !== "verified") { out.counts.notVerified++; continue; }
      const evidence = await deps.ledger.getEvidence(projectId, c.evidenceIds);
      const sources = new Set([...evidence.values()].map((e) => e.sourceId));
      out.sections[SECTION_OF[ins.type]].push({
        claimId: c.id, text: c.text, claimType: c.claimType, strength: c.strength, kind: c.kind, confidence: ins.confidence,
        evidenceIds: c.evidenceIds, quotes: c.evidenceIds.flatMap((id) => evidence.get(id)?.quote ?? []), sourceCount: sources.size, runId, ...(ins.themeId ? { themeId: ins.themeId } : {}),
      });
      out.counts.verified++;
    }
  }
  return out;
}

/** The view the sentence check works from: claim text and quotes, nothing else. */
export const toCheckClaims = (claims: GatheredClaim[]): Map<string, SourceClaim> => new Map(claims.map((c) => [c.claimId, { text: c.text, quotes: c.quotes }]));
