// H18 for the report: the run goes through the reportRun Mastra workflow, so it has an app.runs row (module run id = report id), its spend
// carries the Mastra run id, and a crash never restarts it at boot (autoRestartActiveRuns: false). Fakes only: no model, no database.
import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { describe, expect, it } from "vitest";
import { memoryRunStore } from "../src/harness/store-memory";
import type { ReportDeps } from "../src/report/run";
import { createReportWorkflow, REPORT_WORKFLOW } from "../src/report/workflow";
import { memorySpendStore, type SpendStore } from "../src/spend/store";
import { NOW, quietFakes, reportWorld, scriptedWriter } from "./helpers/report-fakes";

const MODEL = "bedrock/deepseek.v3.2";
const PRICE = { inPerMTok: 1, outPerMTok: 2 };

async function setup(o: { projectUsd?: number; spendStore?: SpendStore; report?: Partial<ReportDeps> } = {}) {
  const w = await reportWorld();
  const scripted = scriptedWriter((_ids, prompt) => (/Section: audience/.test(prompt) ? [{ text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: [w.claims.seg1.id] }] : []));
  // Like the real writer (writer.ts), the fake pays for its call through the budget it is given: no model is called.
  const writer: ReportDeps["writer"] = async (a) => { a.budget.spend("model", { inputTokens: 100, outputTokens: 10 }); return scripted(a); };
  const spend = o.spendStore ?? memorySpendStore();
  const runs = memoryRunStore();
  const report: ReportDeps = { reports: w.reports, insights: w.insights, ledger: w.ledger, briefs: w.briefs, writer, writerModel: MODEL, ...quietFakes(), clock: () => NOW, ...o.report };
  const wf = createReportWorkflow({ report, spend: { store: spend, clock: () => NOW, caps: { projectUsd: o.projectUsd ?? 5, totalUsd: 50 }, defaultModelId: MODEL }, holdUsd: 0.75, price: PRICE }, { store: runs, clock: () => NOW });
  const reportId = await w.reports.startReport({ projectId: "p1", insightRunIds: [w.run], now: NOW });
  const input = { projectId: "p1", reportId, insightRunIds: [w.run] };
  return { w, spend, runs, wf, reportId, input };
}
type Out = { reportId: string; status: string; stopReason?: string; counts: Record<string, number> };
const resultOf = (r: unknown) => (r as { result: Out }).result;

describe("reportRun workflow", () => {
  it("writes one app.runs row whose module run id is the report id, and finishes the report done", async () => {
    const s = await setup();
    const r = await (await s.wf.createRun({ runId: "wf-rpt-1" })).start({ inputData: s.input });
    expect(r.status).toBe("success");
    expect(resultOf(r)).toMatchObject({ reportId: s.reportId, status: "done" });
    const row = await s.runs.get("p1", "wf-rpt-1");
    expect(row).toMatchObject({ workflowId: REPORT_WORKFLOW, runKind: "report", trigger: "founder", moduleRunId: s.reportId, status: "success" });
    expect((await s.w.reports.getReport("p1", s.reportId))?.status).toBe("done");
  });

  it("H18: every spend event carries the Mastra run id, and the spend run id stays the report id (the hold key)", async () => {
    const s = await setup();
    const r = await (await s.wf.createRun({ runId: "wf-rpt-2" })).start({ inputData: s.input });
    expect(r.status).toBe("success");
    const ev = await s.spend.events("p1");
    expect(ev.length).toBeGreaterThan(0);
    expect(ev.every((e) => e.wfRunId === "wf-rpt-2" && e.runId === s.reportId && e.runKind === "report")).toBe(true);
    // The hold was released: the whole month cap can be held again.
    expect((await s.spend.hold({ runId: "other", projectId: "p1", usd: 4.9, day: "2026-11-10", projectDayCapUsd: 50, totalDayCapUsd: 50, month: "2026-11", projectCapUsd: 5, totalCapUsd: 50, now: NOW, ttlMs: 1000 })).ok).toBe(true);
  });

  it("a run refused by the money limit ends cancelled with the cap reason, and the report ends failed naming it", async () => {
    const s = await setup({ projectUsd: 0.1 });
    const r = await (await s.wf.createRun({ runId: "wf-rpt-3" })).start({ inputData: s.input });
    expect(r.status).toBe("success");
    expect(resultOf(r)).toMatchObject({ status: "cancelled", stopReason: "monthly_cap" });
    expect(await s.runs.get("p1", "wf-rpt-3")).toMatchObject({ status: "cancelled", stopReason: "monthly_cap" });
    const rep = await s.w.reports.getReport("p1", s.reportId);
    expect(rep?.status).toBe("failed");
    expect(rep?.gaps).toEqual([{ reason: "monthly_cap" }]);
  });

  it("a report that fails inside the run ends the run row failed", async () => {
    const s = await setup({ report: { briefs: { latest: async () => { throw new Error("db down"); } } } });
    const r = await (await s.wf.createRun({ runId: "wf-rpt-4" })).start({ inputData: s.input });
    expect(resultOf(r)).toMatchObject({ status: "failed" });
    expect((await s.runs.get("p1", "wf-rpt-4"))?.status).toBe("failed");
    expect((await s.w.reports.getReport("p1", s.reportId))?.status).toBe("failed");
  });

  it("an unexpected throw (the spend record is down) fails the run and still closes the report failed", async () => {
    const broken = { ...memorySpendStore(), hold: async () => { throw new Error("spend store down"); } } as SpendStore;
    const s = await setup({ spendStore: broken });
    const r = await (await s.wf.createRun({ runId: "wf-rpt-5" })).start({ inputData: s.input });
    expect(r.status).toBe("failed");
    expect((await s.runs.get("p1", "wf-rpt-5"))?.status).toBe("failed");
    const rep = await s.w.reports.getReport("p1", s.reportId);
    expect(rep?.status).toBe("failed");
    expect(rep?.gaps).toEqual([{ reason: "section_failed" }]);
  });

  it("refuses input that is not a report id before any step runs", async () => {
    const s = await setup();
    await expect((await s.wf.createRun()).start({ inputData: { ...s.input, reportId: "not-a-report" } })).rejects.toThrow(/reportId/);
    await expect((await s.wf.createRun()).start({ inputData: { ...s.input, insightRunIds: [] } })).rejects.toThrow(/insightRunIds/);
    expect((await s.w.reports.getReport("p1", s.reportId))?.status).toBe("running");
  });

  it("is never restarted at boot after a crash, so a report never spends twice", async () => {
    const s = await setup();
    expect(s.wf.options.autoRestartActiveRuns).toBe(false);
    const mastra = new Mastra({ workflows: { [REPORT_WORKFLOW]: s.wf }, storage: new InMemoryStore() });
    expect(mastra.getWorkflow(REPORT_WORKFLOW).options.autoRestartActiveRuns).toBe(false);
  });
});
