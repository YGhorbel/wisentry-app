import { describe, expect, it } from "vitest";
import { DEFAULT_BUDGET, budgetFromEnv, createBudget } from "../src/listener/budget";

describe("run budget", () => {
  it("quote refuses once model calls would pass the cap", () => {
    const b = createBudget({ ...DEFAULT_BUDGET, maxModelCalls: 2 });
    for (let i = 0; i < 2; i++) { expect(b.quote("model", { inputTokens: 10, outputTokens: 10 })).toBe(true); b.spend("model", { inputTokens: 10, outputTokens: 10 }); }
    expect(b.quote("model", { inputTokens: 10, outputTokens: 10 })).toBe(false);
  });
  it("quote refuses when the estimate would pass the token cap, even before any spend", () => {
    const b = createBudget({ ...DEFAULT_BUDGET, maxInputTokens: 100 });
    expect(b.quote("model", { inputTokens: 101, outputTokens: 1 })).toBe(false);
    expect(b.quote("model", { inputTokens: 100, outputTokens: 1 })).toBe(true);
  });
  it("stops pages, paid calls and embedding texts at their caps", () => {
    const b = createBudget({ ...DEFAULT_BUDGET, maxPages: 1, maxPaidCalls: 0, maxEmbedTexts: 5 });
    expect(b.quote("page", {})).toBe(true); b.spend("page", {});
    expect(b.quote("page", {})).toBe(false);
    expect(b.quote("paid", {})).toBe(false);
    expect(b.quote("embed", { n: 6 })).toBe(false);
    expect(b.quote("embed", { n: 5 })).toBe(true);
  });
  it("tracks what was spent", () => {
    const b = createBudget(DEFAULT_BUDGET);
    b.spend("model", { inputTokens: 30, outputTokens: 5 }); b.spend("model", { inputTokens: 20, outputTokens: 5 }); b.spend("page", {}); b.spend("embed", { n: 3 });
    expect(b.spent()).toEqual({ modelCalls: 2, paidCalls: 0, pages: 1, embedTexts: 3, inputTokens: 50, outputTokens: 10 });
  });
  it("cost is null without a price and computed with one", () => {
    const free = createBudget(DEFAULT_BUDGET); free.spend("model", { inputTokens: 1_000_000, outputTokens: 1_000_000 });
    expect(free.costUsd()).toBeNull();
    const priced = createBudget(DEFAULT_BUDGET, { inPerMTok: 0.1, outPerMTok: 0.4 }); priced.spend("model", { inputTokens: 1_000_000, outputTokens: 500_000 });
    expect(priced.costUsd()).toBeCloseTo(0.3, 6);
  });
  it("reads caps and prices from env and ignores nonsense", () => {
    const { budget, price } = budgetFromEnv({ LISTENER_MAX_MODEL_CALLS: "7", LISTENER_MAX_PAGES: "abc", LISTENER_PRICE_IN_PER_MTOK: "0.5", LISTENER_PRICE_OUT_PER_MTOK: "1.5" });
    expect(budget.maxModelCalls).toBe(7);
    expect(budget.maxPages).toBe(DEFAULT_BUDGET.maxPages);
    expect(price).toEqual({ inPerMTok: 0.5, outPerMTok: 1.5 });
    expect(budgetFromEnv({}).price).toBeUndefined();
  });
});
