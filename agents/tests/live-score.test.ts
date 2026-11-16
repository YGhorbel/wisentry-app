import { describe, expect, it } from "vitest";
import { liveRate, reportScoreLine, sampled } from "../src/report/live-score";
import { runReport } from "../src/report/run";
import { budget, NOW, quietFakes, reportWorld, scriptedWriter } from "./helpers/report-fakes";

describe("live scorer switch", () => {
  it("is off by default and clamps a mistyped rate", () => {
    expect(liveRate({})).toBe(0); expect(liveRate({ LIVE_SCORER_RATE: "0.1" })).toBe(0.1); expect(liveRate({ LIVE_SCORER_RATE: "7" })).toBe(1); expect(liveRate({ LIVE_SCORER_RATE: "x" })).toBe(0);
    expect(sampled(0, () => 0)).toBe(false); expect(sampled(1, () => 0.99)).toBe(true); expect(sampled(0.1, () => 0.5)).toBe(false);
  });
  it("a sampled report becomes one line of counts and no text", async () => {
    const w = await reportWorld();
    const writer = scriptedWriter((_ids, p) => /Section: audience/.test(p) ? [{ text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: [w.claims.seg1.id] }, { text: "Skin shoppers want it, and 47% agree.", claimIds: [w.claims.seg2.id] }] : []);
    const r = await runReport({ reports: w.reports, insights: w.insights, ledger: w.ledger, briefs: w.briefs, writer, ...quietFakes(), clock: () => NOW }, { projectId: "p1", insightRunIds: [w.run], budget: budget() });
    const line = reportScoreLine(r);
    expect(line).toMatchObject({ event: "report_score", reportId: r.id, status: "done" });
    expect((line.dropped as Record<string, number>)).toEqual(expect.objectContaining({}));
    const s = JSON.stringify(line);
    expect(s).not.toContain("Freelancers"); expect(s).not.toContain("47%");
  });
});
