import { emptyBrief, type Brief } from "../../src/brief/schema";
import { newInsightId, type Insight } from "../../src/insights/schema";
import { memoryInsightStore } from "../../src/insights/store";
import { newClaimId, newSourceId, type Claim } from "../../src/ledger/schema";
import { memoryLedgerStore } from "../../src/ledger/store";
import { createBudget, DEFAULT_BUDGET } from "../../src/listener/budget";
import type { ReportDeps } from "../../src/report/run";
import { memoryReportStore } from "../../src/report/store";
import type { Draft } from "../../src/report/check";
import type { SectionWriter } from "../../src/report/writer";

export const NOW = new Date("2026-11-10T00:00:00Z");
export const budget = () => createBudget(DEFAULT_BUDGET);
const TEXT = "I need something that splits invoices between my 3 clients without a spreadsheet. Halo made my face sting for hours. Lumen is gentle on skin.";

/** A finished insight run with verified claims: two segments and two objections (one objection naming Halo, one naming Lumen). */
export async function reportWorld(projectId = "p1") {
  const ledger = memoryLedgerStore(), insights = memoryInsightStore(), reports = memoryReportStore();
  const src = await ledger.addSource({ id: newSourceId(), projectId, url: "https://example.com/t/1", sourceType: "fixture", fetchedAt: NOW.toISOString(), text: TEXT, textHash: `h-${projectId}`, threadKey: "t1" });
  const ev = async (quote: string) => (await ledger.addEvidence({ projectId, sourceId: src.id, quote, kind: "observed", confidence: 0.9, language: "en" })).id;
  const run = await insights.startRun({ projectId, mode: "segments", quote: {}, now: NOW });
  const made: Array<{ id: string; type: Insight["type"] }> = [];
  const add = async (type: Insight["type"], text: string, quote: string, status: Claim["status"] = "verified") => {
    const c: Claim = { id: newClaimId(), text, claimType: type === "segment" ? "segment" : "objection", evidenceIds: [await ev(quote)], strength: "moderate", kind: "observed", status, caveats: [], reasons: [] };
    await ledger.saveClaims(projectId, run, [c]);
    made.push({ id: c.id, type });
    return c;
  };
  const seg1 = await add("segment", "Freelancers ask for a tool that splits invoices across 3 clients.", "splits invoices between my 3 clients");
  const seg2 = await add("segment", "Skin-sensitive shoppers want a gentle product.", "Lumen is gentle on skin");
  const obj1 = await add("objection", "Reviewers complain that Halo stings sensitive skin.", "Halo made my face sting");
  const obj2 = await add("objection", "Reviewers say Lumen is gentle on skin.", "Lumen is gentle on skin");
  await insights.saveInsights(projectId, run, made.map((m) => ({ id: newInsightId(), projectId, runId: run, type: m.type, claimId: m.id, confidence: "medium" as const })));
  await insights.finishRun(projectId, run, { status: "done", counts: {}, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null, gaps: [], now: NOW });
  const brief: Brief = emptyBrief({ projectId, createdBy: "site" });
  const briefs = { latest: async () => brief };
  return { ledger, insights, reports, run, briefs, claims: { seg1, seg2, obj1, obj2 } };
}

/** A scripted writer: returns the drafts for the claim ids found in the prompt. */
export const scriptedWriter = (pick: (ids: string[], prompt: string) => Draft[]): SectionWriter => async ({ prompt }) => ({
  kind: "ok", usage: { inputTokens: 10, outputTokens: 5 }, drafts: pick([...prompt.matchAll(/<claim id="(clm_[a-z0-9]{20})"/g)].map((m) => m[1]), prompt),
});

export type Fakes = Pick<ReportDeps, "labeller" | "readThrough">;
export const quietFakes = (): Fakes => ({
  labeller: async () => ({ kind: "ok", labels: [], usage: { inputTokens: 1, outputTokens: 1 } }),
  readThrough: async () => ({ kind: "ok", edits: [], usage: { inputTokens: 1, outputTokens: 1 } }),
});
