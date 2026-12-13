// H18: spend events carry the Mastra workflow run id (spend_events.wf_run_id, 0035), so a run's cost is read from spend. Fakes only.
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { charged } from "../src/spend/charge";
import { openProjectBudget } from "../src/spend/project-budget";
import { memorySpendStore, runCostOf } from "../src/spend/store";
import { pgSpendStore } from "../src/spend/store-pg";

const T0 = new Date("2026-11-18T10:00:00Z");
const MODEL = "bedrock/deepseek.v3.2";
const mk = () => { const store = memorySpendStore(); return { store, deps: { store, clock: () => T0, caps: { projectUsd: 5, totalUsd: 50 }, defaultModelId: MODEL } }; };

describe("openProjectBudget tags spend with the workflow run id", () => {
  it("writes wfRunId on every event and keeps the spend runId as the hold key", async () => {
    const d = mk();
    const pb = await openProjectBudget(d.deps, { projectId: "p1", runKind: "listener", runId: "lr_1:2", wfRunId: "wf-abc", holdUsd: 0.5 });
    if (!pb.ok) throw new Error("refused");
    pb.budget.spend("model", { inputTokens: 1000, outputTokens: 100, modelId: MODEL });
    pb.budget.spend("paid", { usd: 0.01 });
    await pb.close();
    const ev = await d.store.events("p1");
    expect(ev.map((e) => [e.runId, e.wfRunId])).toEqual([["lr_1:2", "wf-abc"], ["lr_1:2", "wf-abc"]]);
  });
  it("without a wfRunId the event has none (old rows and runs outside a workflow keep NULL)", async () => {
    const d = mk();
    const pb = await openProjectBudget(d.deps, { projectId: "p1", runKind: "enrich", runId: "enrich:x", holdUsd: 0.5 });
    if (!pb.ok) throw new Error("refused");
    pb.budget.spend("paid", { usd: 0.01 });
    await pb.close();
    const [e] = await d.store.events("p1");
    expect(e).toBeDefined();
    expect("wfRunId" in e!).toBe(false);
  });
  it("refuses a wfRunId that is not an id (empty or over 200 characters) before taking a hold", async () => {
    const d = mk();
    await expect(openProjectBudget(d.deps, { projectId: "p1", runKind: "x", runId: "r", wfRunId: "", holdUsd: 0.5 })).rejects.toThrow();
    await expect(openProjectBudget(d.deps, { projectId: "p1", runKind: "x", runId: "r", wfRunId: "w".repeat(201), holdUsd: 0.5 })).rejects.toThrow();
    const free = await d.store.hold({ runId: "other", projectId: "p1", usd: 5, day: "2026-11-18", projectDayCapUsd: 50, totalDayCapUsd: 50, month: "2026-11", projectCapUsd: 5, totalCapUsd: 50, now: T0, ttlMs: 1000 });
    expect(free.ok).toBe(true); // no hold was left behind
  });
});

describe("charged() passes the workflow run id", () => {
  it("writes wfRunId on the call's event", async () => {
    const d = mk();
    const r = await charged(d.deps, { projectId: "p1", runKind: "brief_extract", wfRunId: "wf-brief", holdUsd: 0.1, estimate: { inputTokens: 1000, outputTokens: 100 } },
      async () => ({ usage: { inputTokens: 500, outputTokens: 50 } }), (v) => v.usage);
    expect(r.ok).toBe(true);
    expect((await d.store.events("p1")).map((e) => e.wfRunId)).toEqual(["wf-brief"]);
  });
  it("leaves it out when none is given", async () => {
    const d = mk();
    await charged(d.deps, { projectId: "p1", runKind: "onboarding", holdUsd: 0.1, estimate: { inputTokens: 1000, outputTokens: 100 } }, async () => ({ usage: { inputTokens: 5, outputTokens: 5 } }), (v) => v.usage);
    expect((await d.store.events("p1"))[0]?.wfRunId).toBeUndefined();
  });
});

describe("runCostOf: the app.run_costs view over the memory store", () => {
  it("sums one run's events per project, counts model and paid calls, and ignores untagged and other runs", async () => {
    const s = memorySpendStore();
    const ev = (o: { projectId?: string; wfRunId?: string; kind: "model" | "paid"; usd: number; inputTokens?: number; outputTokens?: number }) =>
      s.append({ projectId: o.projectId ?? "p1", runKind: "listener", runId: "lr_1:1", kind: o.kind, inputTokens: o.inputTokens ?? 0, outputTokens: o.outputTokens ?? 0, usd: o.usd, at: T0, ...(o.wfRunId ? { wfRunId: o.wfRunId } : {}) });
    await ev({ wfRunId: "wf-1", kind: "model", usd: 0.25, inputTokens: 1000, outputTokens: 200 });
    await ev({ wfRunId: "wf-1", kind: "model", usd: 0.5, inputTokens: 2000, outputTokens: 300 });
    await ev({ wfRunId: "wf-1", kind: "paid", usd: 0.125 });
    await ev({ wfRunId: "wf-2", kind: "paid", usd: 9 });
    await ev({ kind: "paid", usd: 7 }); // an old row: no wf_run_id
    await ev({ projectId: "p2", wfRunId: "wf-1", kind: "paid", usd: 3 }); // another project never counts
    expect(runCostOf(await s.events("p1"), "p1", "wf-1")).toEqual({ usd: 0.875, inputTokens: 3000, outputTokens: 500, modelCalls: 2, pages: 0, paidCalls: 1 });
    expect(runCostOf(await s.events("p1"), "p1", "wf-none")).toBeUndefined();
  });
});

describe("pgSpendStore writes and reads wf_run_id", () => {
  type Call = { text: string; params: unknown[] };
  const fake = (rows: unknown[] = []) => {
    const calls: Call[] = [];
    const query = async (text: string, params: unknown[] = []) => { calls.push({ text, params }); return { rows, rowCount: rows.length }; };
    return { calls, pool: { query } as unknown as pg.Pool };
  };
  const base = { projectId: "p1", runKind: "monitor", runId: "mr_1", kind: "model" as const, modelId: MODEL, inputTokens: 10, outputTokens: 5, usd: 0.01, at: T0 };
  it("inserts wf_run_id, NULL when the event has none", async () => {
    const f = fake();
    await pgSpendStore(f.pool).append({ ...base, wfRunId: "wf-m" });
    await pgSpendStore(f.pool).append(base);
    expect(f.calls[0]!.text).toMatch(/wf_run_id/);
    expect(f.calls[0]!.params[9]).toBe("wf-m"); // $10; vendor ($11, 0047) comes after it
    expect(f.calls[1]!.params[9]).toBeNull();
  });
  it("reads wf_run_id back, and leaves it out for a NULL row", async () => {
    const row = { project_id: "p1", run_kind: "monitor", run_id: "mr_1", kind: "paid", model_id: null, input_tokens: 0, output_tokens: 0, usd: "0.01", at: T0 };
    const f = fake([{ ...row, wf_run_id: "wf-m" }, { ...row, wf_run_id: null }]);
    const [a, b] = await pgSpendStore(f.pool).events("p1");
    expect(a!.wfRunId).toBe("wf-m");
    expect("wfRunId" in b!).toBe(false);
  });
});
