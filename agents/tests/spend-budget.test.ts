import { describe, expect, it } from "vitest";
import { createBudget, DEFAULT_BUDGET } from "../src/listener/budget";
import { priceModel } from "../src/spend/prices";
import { monthlyCapMessage, openProjectBudget } from "../src/spend/project-budget";
import { memorySpendStore, type SpendStore } from "../src/spend/store";

const T0 = new Date("2026-11-15T10:00:00Z");
const caps = { projectUsd: 5, totalUsd: 50 };
const mk = (store: SpendStore = memorySpendStore()) => ({ store, deps: { store, clock: () => T0, caps, defaultModelId: "bedrock/mistral.mistral-large-3-675b-instruct" } });
const open = (d: ReturnType<typeof mk>, projectId = "p1", runId = "r1", holdUsd = 0.5) => openProjectBudget(d.deps, { projectId, runKind: "report", runId, holdUsd });

describe("prices", () => {
  it("prices a listed model and prices an unknown one at the dearest listed model", () => {
    expect(priceModel("bedrock/deepseek.v3.2")).toEqual({ inPerM: 0.62, outPerM: 1.85 });
    const unknown = priceModel("bedrock/some.new-model");
    expect(unknown.inPerM).toBeGreaterThanOrEqual(3);
    expect(unknown.outPerM).toBeGreaterThanOrEqual(15);
  });
  it("strips the inference-profile prefix", () => {
    expect(priceModel("bedrock/us.anthropic.claude-sonnet-4-6")).toEqual({ inPerM: 3.3, outPerM: 16.5 });
  });
});

describe("project budget", () => {
  it("lets a call through under the limit and records one spend event with ids and numbers only", async () => {
    const d = mk(); const r = await open(d);
    if (!r.ok) throw new Error("refused");
    expect(r.budget.quote("model", { inputTokens: 1000, outputTokens: 500 })).toBe(true);
    r.budget.spend("model", { inputTokens: 1000, outputTokens: 500, modelId: "bedrock/deepseek.v3.2" });
    await r.close();
    const spent = await d.store.monthSpend("p1", "2026-11");
    expect(spent).toBeCloseTo((1000 / 1e6) * 0.62 + (500 / 1e6) * 1.85, 8);
    expect(Object.keys((await d.store.events("p1"))[0]!).sort()).toEqual(["at", "inputTokens", "kind", "modelId", "outputTokens", "projectId", "runId", "runKind", "usd"]);
  });
  it("refuses at start when the month's spend plus the quote would pass the project limit", async () => {
    const d = mk();
    await d.store.append({ projectId: "p1", runKind: "report", runId: "old", kind: "paid", inputTokens: 0, outputTokens: 0, usd: 4.9, at: T0 });
    const r = await open(d, "p1", "r2", 0.5);
    expect(r).toMatchObject({ ok: false, reason: "monthly_cap" });
    if (!r.ok) expect(r.message).toContain("$5.00 monthly limit");
  });
  it("refuses with total_cap when all projects together are over", async () => {
    const d = mk();
    for (let i = 0; i < 10; i++) await d.store.append({ projectId: `q${i}`, runKind: "report", runId: `o${i}`, kind: "paid", inputTokens: 0, outputTokens: 0, usd: 4.99, at: T0 });
    expect(await open(d, "fresh", "r3", 0.5)).toMatchObject({ ok: false, reason: "total_cap" });
  });
  it("stops a run mid-way: a quote that no longer fits is refused", async () => {
    const d = mk(); const r = await open(d, "p1", "r1", 0.05);
    if (!r.ok) throw new Error("refused");
    expect(r.budget.quote("paid", { usd: 0.03 })).toBe(true);
    r.budget.spend("paid", { usd: 0.03 });
    expect(r.budget.quote("paid", { usd: 0.03 })).toBe(false);
    await r.close();
  });
  it("two runs cannot both hold the last dollars", async () => {
    const d = mk();
    await d.store.append({ projectId: "p1", runKind: "report", runId: "old", kind: "paid", inputTokens: 0, outputTokens: 0, usd: 4.0, at: T0 });
    const a = await open(d, "p1", "ra", 0.8);
    const b = await open(d, "p1", "rb", 0.8);
    expect(a.ok).toBe(true);
    expect(b).toMatchObject({ ok: false, reason: "monthly_cap" });
    if (a.ok) await a.close();
    expect((await open(d, "p1", "rc", 0.8)).ok).toBe(true); // the hold is released on close
  });
  it("a raised limit for the project is honoured", async () => {
    const d = mk(); await d.store.setLimit("p1", 20);
    await d.store.append({ projectId: "p1", runKind: "report", runId: "old", kind: "paid", inputTokens: 0, outputTokens: 0, usd: 6, at: T0 });
    expect((await open(d)).ok).toBe(true);
  });
  it("fails closed: when the spend record cannot be written the next quote is refused", async () => {
    const base = memorySpendStore();
    let fail = false;
    const store: SpendStore = { ...base, append: async (e) => { if (fail) throw new Error("db down"); return base.append(e); } };
    const d = mk(store); const r = await open(d);
    if (!r.ok) throw new Error("refused");
    fail = true;
    r.budget.spend("paid", { usd: 0.01 });
    await new Promise((x) => setTimeout(x, 0));
    expect(r.budget.quote("paid", { usd: 0.01 })).toBe(false);
    await r.close();
  });
  it("works as the parent of a run budget: the child's own caps still apply, and the parent is charged", async () => {
    const d = mk(); const r = await open(d, "p1", "r1", 0.01);
    if (!r.ok) throw new Error("refused");
    const child = createBudget({ ...DEFAULT_BUDGET }, undefined, r.budget);
    expect(child.quote("paid", { usd: 0.02 })).toBe(false); // the parent's hold of $0.01 is the ceiling
    expect(child.quote("paid", { usd: 0.005 })).toBe(true);
    child.spend("paid", { usd: 0.005 });
    expect(r.budget.costUsd()).toBeCloseTo(0.005, 8);
    await r.close();
  });
  it("the message names the limit and the first of next month", () => {
    expect(monthlyCapMessage("monthly_cap", 5, T0)).toBe("This project reached its $5.00 monthly limit. Nothing more runs until 1 December unless the limit is raised.");
    expect(monthlyCapMessage("total_cap", 50, T0)).toContain("overall monthly limit");
  });
});
