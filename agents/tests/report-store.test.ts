import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { newClaimId } from "../src/ledger/schema";
import { newInsightRunId } from "../src/insights/schema";
import { newSentenceId, type SectionResult } from "../src/report/schema";
import { memoryReportStore, pgReportStore, type ReportStore } from "../src/report/store";

const rid = () => Math.random().toString(36).slice(2, 10);
const section = (sectionId: SectionResult["sectionId"], text = "Freelancers ask for a tool."): SectionResult => ({
  sectionId, status: "ready", sentences: [{ id: newSentenceId(), text, claimIds: [newClaimId()] }], facts: [{ label: "claims", value: 1 }], gaps: [], dropped: { number_not_shown: 1 }, usage: { inputTokens: 10, outputTokens: 5 },
});
const done = (over = {}) => ({ status: "done" as const, contradictions: [], gaps: [{ reason: "section_not_available" }], readthrough: "skipped" as const, counts: { sections: 2 }, costUsd: 0.05, now: new Date(), ...over });

function contract(name: string, make: () => Promise<{ store: ReportStore; a: string; b: string }>) {
  describe(name, () => {
    it("a report of another project is invisible and cannot be written to", async () => {
      const { store, a, b } = await make();
      const id = await store.startReport({ projectId: a, insightRunIds: [newInsightRunId()], now: new Date() });
      expect((await store.getReport(a, id))?.status).toBe("running");
      expect(await store.getReport(b, id)).toBeUndefined();
      await expect(store.saveSection(b, id, section("audience"))).rejects.toThrow();
      await expect(store.finishReport(b, id, done())).rejects.toThrow();
      await expect(store.addFeedback(b, { reportId: id, sectionId: "audience", value: "up" })).rejects.toThrow();
    });
    it("sections are saved one by one and a re-save replaces the section", async () => {
      const { store, a } = await make();
      const id = await store.startReport({ projectId: a, insightRunIds: [], now: new Date() });
      await store.saveSection(a, id, section("audience"));
      expect((await store.getReport(a, id))?.sections.map((s) => s.sectionId)).toEqual(["audience"]);
      await store.saveSection(a, id, section("demand_objections"));
      await store.saveSection(a, id, section("audience", "Edited sentence about freelancers."));
      const r = await store.getReport(a, id);
      expect(r?.sections.map((s) => s.sectionId).sort()).toEqual(["audience", "demand_objections"]);
      expect(r?.sections.find((s) => s.sectionId === "audience")?.sentences[0].text).toBe("Edited sentence about freelancers.");
    });
    it("finish records status, gaps and counts, and cannot happen twice", async () => {
      const { store, a } = await make();
      const id = await store.startReport({ projectId: a, briefVersionId: "bv1", insightRunIds: [], now: new Date() });
      await store.finishReport(a, id, done());
      const r = await store.getReport(a, id);
      expect(r).toMatchObject({ status: "done", briefVersionId: "bv1", readthrough: "skipped", counts: { sections: 2 }, costUsd: 0.05, gaps: [{ reason: "section_not_available" }] });
      expect(r?.finishedAt).toBeInstanceOf(Date);
      await expect(store.finishReport(a, id, done())).rejects.toThrow();
    });
    it("closeStale fails a running report with no progress since the cutoff and leaves fresh and finished ones alone", async () => {
      const { store, a, b } = await make();
      const now = new Date(), old = new Date(now.getTime() - 2 * 3600_000), before = new Date(now.getTime() - 30 * 60_000);
      const dead = await store.startReport({ projectId: a, insightRunIds: [], now: old });
      const deadB = await store.startReport({ projectId: b, insightRunIds: [], now: old });
      const slow = await store.startReport({ projectId: a, insightRunIds: [], now: old });
      await store.saveSection(a, slow, section("audience")); // progress just now: still alive
      const fresh = await store.startReport({ projectId: a, insightRunIds: [], now });
      const finished = await store.startReport({ projectId: a, insightRunIds: [], now: old });
      await store.finishReport(a, finished, done());
      const closed = await store.closeStale({ before, now, reason: "abandoned_no_heartbeat", limit: 1000 });
      expect(closed).toEqual(expect.arrayContaining([{ projectId: a, reportId: dead }, { projectId: b, reportId: deadB }]));
      const ids = closed.map((c) => c.reportId);
      for (const id of [slow, fresh, finished]) expect(ids).not.toContain(id);
      expect(await store.getReport(a, dead)).toMatchObject({ status: "failed", gaps: [{ reason: "abandoned_no_heartbeat" }], readthrough: "skipped", counts: { "gap.abandoned_no_heartbeat": 1 } });
      expect((await store.getReport(a, dead))?.finishedAt).toBeInstanceOf(Date);
      expect((await store.getReport(a, slow))?.status).toBe("running");
      expect((await store.getReport(a, fresh))?.status).toBe("running");
      expect((await store.getReport(a, finished))?.status).toBe("done");
      // Idempotent: a second pass closes nothing of these, and a late finish from a slow process is refused.
      expect((await store.closeStale({ before, now, reason: "abandoned_no_heartbeat", limit: 1000 })).map((c) => c.reportId)).not.toContain(dead);
      await expect(store.finishReport(a, dead, done())).rejects.toThrow();
    });
    it("closeStale refuses a reason that is not a reason id and a limit out of range", async () => {
      const { store } = await make();
      const now = new Date();
      await expect(store.closeStale({ before: now, now, reason: "free text", limit: 10 })).rejects.toThrow();
      await expect(store.closeStale({ before: now, now, reason: "abandoned_no_heartbeat", limit: 0 })).rejects.toThrow();
    });
    it("feedback accepts only the enums and is listed per report", async () => {
      const { store, a } = await make();
      const id = await store.startReport({ projectId: a, insightRunIds: [], now: new Date() });
      await store.addFeedback(a, { reportId: id, sectionId: "audience", value: "down", reason: "unclear" });
      expect(await store.listFeedback(a, id)).toEqual([{ reportId: id, sectionId: "audience", value: "down", reason: "unclear" }]);
      await expect(store.addFeedback(a, { reportId: id, sectionId: "audience", value: "meh" } as never)).rejects.toThrow();
      await expect(store.addFeedback(a, { reportId: id, sectionId: "audience", value: "up", reason: "free text" } as never)).rejects.toThrow();
    });
  });
}

contract("memory report store", async () => ({ store: memoryReportStore(), a: `p-${rid()}`, b: `p-${rid()}` }));

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
describe.skipIf(!pool)("postgres report store (needs DATABASE_URL and the migrated schema)", () => {
  contract("pg", async () => ({ store: pgReportStore(pool!), a: `p-${rid()}`, b: `p-${rid()}` }));
  afterAll(async () => { await pool?.end(); });
});
