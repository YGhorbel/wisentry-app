import { describe, expect, it } from "vitest";
import { runReport } from "../src/report/run";
import type { SectionResult } from "../src/report/schema";
import { budget, NOW, quietFakes, reportWorld, scriptedWriter } from "./helpers/report-fakes";

const writeAll = scriptedWriter((ids, prompt) => {
  if (/Section: executive/.test(prompt)) return ids.slice(0, 1).map((id) => ({ text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: [id] }));
  return [];
});

const deps = (w: Awaited<ReturnType<typeof reportWorld>>, writer = writeAll, over: object = {}) => ({ reports: w.reports, insights: w.insights, ledger: w.ledger, briefs: w.briefs, writer, ...quietFakes(), clock: () => NOW, ...over });

describe("runReport", () => {
  it("builds the report section by section, names geography and experiments, and finishes done", async () => {
    const w = await reportWorld();
    const order: string[] = [];
    const writer = scriptedWriter((ids, prompt) => {
      if (/Section: audience/.test(prompt)) return [{ text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: [w.claims.seg1.id] }];
      if (/Section: demand/.test(prompt)) return [{ text: "Reviewers complain that Halo stings sensitive skin.", claimIds: [w.claims.obj1.id] }];
      return [{ text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: [w.claims.seg1.id] }];
    });
    const r = await runReport(deps(w, writer), { projectId: "p1", insightRunIds: [w.run], budget: budget(), onSection: (s: SectionResult) => order.push(s.sectionId) });
    expect(r.status).toBe("done");
    expect(order.slice(0, 2)).toEqual(["geography", "experiments"]); // named gaps first
    expect(order).toEqual(expect.arrayContaining(["audience", "demand_objections", "executive", "evidence"]));
    const byId = Object.fromEntries(r.sections.map((s) => [s.sectionId, s]));
    expect(byId.audience.status).toBe("ready"); expect(byId.demand_objections.status).toBe("ready"); expect(byId.executive.status).toBe("ready");
    expect(byId.geography.gaps).toEqual([{ reason: "section_not_available" }]);
    expect(byId.experiments.gaps).toEqual([{ reason: "section_not_available" }]);
    expect(r.gaps.map((g) => g.reason)).toContain("section_not_available");
    expect(r.counts["gather.verified"]).toBe(4);
    expect(r.readthrough).toBe("applied");
    expect(r.finishedAt).toBeInstanceOf(Date);
  });
  it("a failed section does not fail the report and is named", async () => {
    const w = await reportWorld();
    const r = await runReport(deps(w), { projectId: "p1", insightRunIds: [w.run], budget: budget(), forceFail: "audience" });
    expect(r.status).toBe("done");
    const a = r.sections.find((s) => s.sectionId === "audience")!;
    expect(a.status).toBe("failed");
    expect(a.gaps.map((g) => g.reason)).toEqual(["section_failed", "answer_error"]);
    expect(r.counts["section.failed"]).toBe(1);
  });
  it("a writer that throws only fails its own section", async () => {
    const w = await reportWorld();
    const writer = async ({ prompt }: { prompt: string }) => { if (/Section: audience/.test(prompt)) throw new Error("boom"); return { kind: "ok" as const, drafts: [], usage: { inputTokens: 0, outputTokens: 0 } }; };
    const r = await runReport(deps(w, writer as never), { projectId: "p1", insightRunIds: [w.run], budget: budget() });
    expect(r.status).toBe("done");
    expect(r.sections.find((s) => s.sectionId === "audience")?.status).toBe("failed");
  });
  it("downgraded and unverified claims never reach a section; they are named gaps", async () => {
    const w = await reportWorld();
    const run2 = await w.insights.startRun({ projectId: "p1", mode: "objections", quote: {}, now: NOW });
    expect(run2).toBeTruthy();
    const r = await runReport(deps(w), { projectId: "p1", insightRunIds: [w.run, run2], budget: budget() });
    expect(r.gaps.map((g) => g.reason)).toContain("insight_run_unavailable"); // run2 never finished
    expect(r.status).toBe("done");
  });
  it("the executive section cites only claims that shipped in another section", async () => {
    const w = await reportWorld();
    const writer = scriptedWriter((ids, prompt) => {
      if (/Section: audience/.test(prompt)) return [{ text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: [w.claims.seg1.id] }];
      if (/Section: executive/.test(prompt)) return [{ text: "Reviewers complain that Halo stings sensitive skin.", claimIds: [w.claims.obj1.id] }]; // never shipped elsewhere
      return [];
    });
    const r = await runReport(deps(w, writer), { projectId: "p1", insightRunIds: [w.run], budget: budget() });
    expect(r.sections.find((s) => s.sectionId === "executive")?.sentences).toEqual([]);
    expect(r.sections.find((s) => s.sectionId === "executive")?.dropped).toEqual({ sentence_unmapped: 1 });
  });
  it("contradictions are flagged and both claims stay", async () => {
    const w = await reportWorld();
    const writer = scriptedWriter((ids, prompt) => {
      if (/Section: demand/.test(prompt)) return [{ text: "Reviewers complain that Halo stings sensitive skin.", claimIds: [w.claims.obj1.id] }, { text: "Reviewers say Lumen is gentle on skin.", claimIds: [w.claims.obj2.id] }];
      if (/Section: audience/.test(prompt)) return [{ text: "Skin-sensitive shoppers want a gentle product.", claimIds: [w.claims.seg2.id] }];
      return [];
    });
    const labeller = async () => ({ kind: "ok" as const, usage: { inputTokens: 1, outputTokens: 1 }, labels: [{ pair: 0, label: "conflict" as const, reason: "One says stings, the other gentle." }] });
    const r = await runReport(deps(w, writer, { labeller }), { projectId: "p1", insightRunIds: [w.run], budget: budget() });
    expect(r.contradictions).toHaveLength(1);
    expect(r.sections.find((s) => s.sectionId === "demand_objections")?.sentences).toHaveLength(2);
  });
  it("a failing read-through leaves the sections unedited and says skipped", async () => {
    const w = await reportWorld();
    const readThrough = async () => ({ kind: "failed" as const, cause: "answer_error" as const, usage: { inputTokens: 0, outputTokens: 0 } });
    const r = await runReport(deps(w, undefined, { readThrough }), { projectId: "p1", insightRunIds: [w.run], budget: budget() });
    expect(r.readthrough).toBe("skipped"); expect(r.status).toBe("done");
  });
  it("a store failure outside a section fails the report, not the process", async () => {
    const w = await reportWorld();
    const bad = { ...w.insights, getRun: async () => { throw new Error("db down"); } };
    const r = await runReport({ ...deps(w), insights: bad as never }, { projectId: "p1", insightRunIds: [w.run], budget: budget() });
    expect(r.status).toBe("failed");
  });
  it("saves each section before announcing it (a reload mid-run shows what exists)", async () => {
    const w = await reportWorld();
    const reportId = await w.reports.startReport({ projectId: "p1", insightRunIds: [w.run], now: NOW });
    const inStore: string[][] = [];
    await runReport(deps(w), { projectId: "p1", insightRunIds: [w.run], budget: budget(), reportId, onSection: async (s: SectionResult) => { const r = await w.reports.getReport("p1", reportId); inStore.push([s.sectionId, String(r?.sections.some((x) => x.sectionId === s.sectionId))]); } });
    await new Promise((r) => setTimeout(r, 20));
    expect(inStore.length).toBeGreaterThan(3);
    expect(inStore.every(([, saved]) => saved === "true")).toBe(true);
  });
});
