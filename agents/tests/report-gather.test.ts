import { describe, expect, it } from "vitest";
import { newInsightId, type Insight } from "../src/insights/schema";
import { memoryInsightStore } from "../src/insights/store";
import { memoryLedgerStore } from "../src/ledger/store";
import { newClaimId, newSourceId, type Claim, type ClaimStatus } from "../src/ledger/schema";
import { gatherVerified, toCheckClaims } from "../src/report/gather";

const NOW = new Date("2026-11-10T00:00:00Z");
const TEXT = "I need something that splits invoices between my 3 clients without a spreadsheet. Halo made my face sting.";

async function world(projectId: string) {
  const ledger = memoryLedgerStore();
  const insights = memoryInsightStore();
  const src = await ledger.addSource({ id: newSourceId(), projectId, url: "https://example.com/t/1", sourceType: "fixture", fetchedAt: NOW.toISOString(), text: TEXT, textHash: `h-${projectId}`, threadKey: "t1" });
  const ev = await ledger.addEvidence({ projectId, sourceId: src.id, quote: "splits invoices between my 3 clients", kind: "observed", confidence: 0.9, language: "en" });
  const run = await insights.startRun({ projectId, mode: "segments", quote: {}, now: NOW });
  const claim = async (status: ClaimStatus, type: Claim["claimType"] = "segment") => {
    const c: Claim = { id: newClaimId(), text: `A ${status} claim about invoices.`, claimType: type, evidenceIds: [ev.id], strength: "moderate", kind: "observed", status, caveats: [], reasons: [] };
    await ledger.saveClaims(projectId, run, [c]);
    return c;
  };
  const insight = (claimId: string, type: Insight["type"]): Insight => ({ id: newInsightId(), projectId, runId: run, type, claimId, confidence: "medium" });
  const finish = () => insights.finishRun(projectId, run, { status: "done", counts: {}, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null, gaps: [], now: NOW });
  return { ledger, insights, run, claim, insight, finish, ev };
}

describe("gatherVerified", () => {
  it("keeps only verified claims, groups by section, and names the rest", async () => {
    const w = await world("p1");
    const v = await w.claim("verified", "segment"), o = await w.claim("verified", "objection"), d = await w.claim("downgraded"), r = await w.claim("rejected"), u = await w.claim("unverified");
    await w.insights.saveInsights("p1", w.run, [w.insight(v.id, "segment"), w.insight(o.id, "objection"), w.insight(d.id, "segment"), w.insight(r.id, "segment"), w.insight(u.id, "segment")]);
    await w.finish();
    const g = await gatherVerified(w, "p1", [w.run]);
    expect(g.sections.audience.map((c) => c.claimId)).toEqual([v.id]);
    expect(g.sections.demand_objections.map((c) => c.claimId)).toEqual([o.id]);
    expect(g.gaps).toEqual([{ reason: "partially_supported", claimId: d.id }]);
    expect(g.counts).toMatchObject({ verified: 2, partiallySupported: 1, notVerified: 2, runs: 1 });
    expect(g.sections.audience[0]).toMatchObject({ quotes: ["splits invoices between my 3 clients"], sourceCount: 1 });
  });
  it("another project's run is unavailable, and an unfinished run too", async () => {
    const w = await world("p1");
    const v = await w.claim("verified");
    await w.insights.saveInsights("p1", w.run, [w.insight(v.id, "segment")]);
    const unfinished = await gatherVerified(w, "p1", [w.run]);
    expect(unfinished.sections.audience).toEqual([]);
    expect(unfinished.gaps).toEqual([{ reason: "insight_run_unavailable" }]);
    await w.finish();
    const other = await gatherVerified(w, "p2", [w.run]);
    expect(other.sections.audience).toEqual([]);
    expect(other.counts.runsUnavailable).toBe(1);
  });
  it("the same claim in two runs is used once, and the check view carries text and quotes only", async () => {
    const w = await world("p1");
    const v = await w.claim("verified");
    await w.insights.saveInsights("p1", w.run, [w.insight(v.id, "segment")]);
    await w.finish();
    const g = await gatherVerified(w, "p1", [w.run, w.run]);
    expect(g.sections.audience).toHaveLength(1);
    expect([...toCheckClaims(g.sections.audience).values()][0]).toEqual({ text: v.text, quotes: ["splits invoices between my 3 clients"] });
  });
});
