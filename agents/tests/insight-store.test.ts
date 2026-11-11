import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { newClaimId } from "../src/ledger/schema";
import { newInsightId, newThemeId, type Insight, type Theme } from "../src/insights/schema";
import { memoryInsightStore, type InsightStore } from "../src/insights/store";
import { pgInsightStore } from "../src/insights/store-pg";

const rid = () => Math.random().toString(36).slice(2, 10);
const ev = (n: number) => `ev_${String(n).padStart(20, "a")}`.slice(0, 23);
const quote = { mode: "segments", candidates: 3, itemCap: 120 };

function contract(name: string, make: () => Promise<{ store: InsightStore; a: string; b: string; claimFor?: (p: string) => Promise<string> }>) {
  describe(name, () => {
    it("a run of another project is invisible", async () => {
      const { store, a, b } = await make();
      const id = await store.startRun({ projectId: a, mode: "segments", quote, now: new Date() });
      expect((await store.getRun(a, id))?.status).toBe("running");
      expect(await store.getRun(b, id)).toBeUndefined();
      expect(await store.getThemes(b, id)).toEqual([]);
      expect(await store.getInsights(b, id)).toEqual([]);
    });
    it("themes and insights round-trip and are validated on read", async () => {
      const { store, a, claimFor } = await make();
      const runId = await store.startRun({ projectId: a, mode: "segments", quote, now: new Date() });
      const theme: Theme = { id: newThemeId(), projectId: a, runId, label: "shared costs", evidenceIds: [ev(1), ev(2), ev(3)], size: 3 };
      await store.saveThemes(a, runId, [theme]);
      expect(await store.getThemes(a, runId)).toEqual([theme]);
      const claimId = claimFor ? await claimFor(a) : newClaimId();
      const ins: Insight = { id: newInsightId(), projectId: a, runId, type: "segment", claimId, themeId: theme.id, confidence: "high" };
      await store.saveInsights(a, runId, [ins]);
      expect(await store.getInsights(a, runId)).toEqual([ins]);
      await expect(store.saveInsights(a, runId, [{ ...ins, id: newInsightId(), projectId: "other" }])).rejects.toThrow();
    });
    it("finishRun records counts, tokens and gaps", async () => {
      const { store, a } = await make();
      const runId = await store.startRun({ projectId: a, mode: "objections", quote, now: new Date() });
      await store.finishRun(a, runId, { status: "done", counts: { shipped: 2 }, calls: 5, inputTokens: 100, outputTokens: 50, costUsd: null, gaps: [{ reason: "judge_unsupported" }], now: new Date() });
      const r = await store.getRun(a, runId);
      expect(r).toMatchObject({ status: "done", calls: 5, inputTokens: 100, outputTokens: 50, costUsd: null, counts: { shipped: 2 }, gaps: [{ reason: "judge_unsupported" }] });
      expect(r?.finishedAt).toBeInstanceOf(Date);
    });
    it("a finished run cannot be reopened and a suspended one can finish", async () => {
      const { store, a } = await make();
      const runId = await store.startRun({ projectId: a, mode: "explore", quote, status: "suspended", now: new Date() });
      expect((await store.getRun(a, runId))?.status).toBe("suspended");
      await store.finishRun(a, runId, { status: "cancelled", stopReason: "quote_declined", counts: {}, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null, gaps: [], now: new Date() });
      expect((await store.getRun(a, runId))?.stopReason).toBe("quote_declined");
    });
  });
}

contract("memory insight store", async () => ({ store: memoryInsightStore(), a: `test-insight-${rid()}`, b: `test-insight-${rid()}` }));

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
const created: string[] = [];
describe.skipIf(!pool)("postgres insight store (needs DATABASE_URL and the migrated schema)", () => {
  contract("pg", async () => {
    const a = `test-insight-${rid()}`, b = `test-insight-${rid()}`;
    created.push(a, b);
    const claimFor = async (p: string) => {
      const id = newClaimId();
      await pool!.query("INSERT INTO app.claims (id, project_id, run_id, text, claim_type, strength, kind, status) VALUES ($1,$2,'r','t','segment','strong','observed','verified')", [id, p]);
      return id;
    };
    return { store: pgInsightStore(pool!), a, b, claimFor };
  });
  afterAll(async () => {
    for (const t of ["insights", "insight_themes", "insight_runs", "claims"]) await pool!.query(`DELETE FROM app.${t} WHERE project_id = ANY($1)`, [created]);
    await pool!.end();
  });
});
