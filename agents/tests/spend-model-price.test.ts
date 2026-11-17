import { describe, expect, it } from "vitest";
import { createBudget } from "../src/listener/budget";
import { forModel } from "../src/spend/model-budget";
import { openProjectBudget } from "../src/spend/project-budget";
import { priceModel } from "../src/spend/prices";
import { memorySpendStore } from "../src/spend/store";
import { createReadThrough } from "../src/report/readthrough";

const T0 = new Date("2026-11-17T10:00:00Z");
const WRITER = "bedrock/moonshotai.kimi-k2.5", READ = "bedrock/us.anthropic.claude-sonnet-4-6";
const open = async (holdUsd = 1) => {
  const store = memorySpendStore();
  const pb = await openProjectBudget({ store, clock: () => T0, caps: { projectUsd: 5, totalUsd: 50 }, defaultModelId: WRITER }, { projectId: "p1", runKind: "report", runId: "r1", holdUsd });
  if (!pb.ok) throw new Error("hold refused");
  return { store, pb };
};

describe("8-a: each model call is priced by its own model", () => {
  it("two calls on different models in one run are charged at their own prices", async () => {
    const { store, pb } = await open();
    const run = createBudget({ maxModelCalls: 9, maxInputTokens: 1e6 * 3, maxOutputTokens: 1e6, maxPages: 0, maxPaidCalls: 0, maxEmbedTexts: 0, maxUsd: 0 }, undefined, pb.budget);
    run.spend("model", { inputTokens: 1_000_000, outputTokens: 0 }); // no model named: the run default (writer)
    forModel(run, READ).spend("model", { inputTokens: 1_000_000, outputTokens: 0 });
    await pb.close();
    expect((await store.events("p1")).map((e) => [e.modelId, e.usd])).toEqual([[WRITER, 0.6], [READ, 3.3]]);
  });
  it("quotes at the named model's price too", async () => {
    const { pb } = await open(0.5);
    const est = { inputTokens: 300_000, outputTokens: 0 }; // 0.18 on the writer, 0.99 on Sonnet
    expect(pb.budget.quote("model", est)).toBe(true);
    expect(forModel(pb.budget, READ).quote("model", est)).toBe(false);
  });
  it("an unknown model id is counted at the dearest listed price (fails closed: it can only trip a cap early)", async () => {
    const { store, pb } = await open(4);
    forModel(pb.budget, "bedrock/vendor.not-a-listed-model").spend("model", { inputTokens: 1_000_000, outputTokens: 1_000_000 });
    await pb.close();
    const dear = priceModel(undefined);
    expect((await store.events("p1"))[0]!.usd).toBeCloseTo(dear.inPerM + dear.outPerM, 8);
    expect(dear.inPerM).toBeGreaterThanOrEqual(priceModel(READ).inPerM);
  });
  it("an explicit model on an estimate is kept", async () => {
    const { store, pb } = await open();
    forModel(pb.budget, READ).spend("model", { inputTokens: 1_000_000, outputTokens: 0, modelId: WRITER });
    await pb.close();
    expect((await store.events("p1"))[0]).toMatchObject({ modelId: WRITER, usd: 0.6 });
  });
  it("does not touch non-model spends", async () => {
    const { store, pb } = await open();
    forModel(pb.budget, READ).spend("paid", { usd: 0.02 });
    await pb.close();
    expect((await store.events("p1"))[0]).toMatchObject({ kind: "paid", usd: 0.02 });
  });
  it("the read-through is charged at its own model, not the run default", async () => {
    const { store, pb } = await open();
    const agent = { generate: async () => ({ usage: { inputTokens: 1_000_000, outputTokens: 0 }, steps: [], object: { edits: [] } }) };
    const fn = createReadThrough(agent as never, READ);
    await fn("prompt", pb.budget);
    await pb.close();
    expect((await store.events("p1")).map((e) => [e.modelId, e.usd])).toEqual([[READ, 3.3]]);
  });
});
