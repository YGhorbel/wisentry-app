import { describe, expect, it, vi } from "vitest";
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
    expect(b.spent()).toEqual({ modelCalls: 2, paidCalls: 0, paidUsd: 0, pages: 1, embedTexts: 3, inputTokens: 50, outputTokens: 10 });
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

  it("a paid quote is refused when the next call would pass maxUsd, and at maxPaidCalls", () => {
    const b = createBudget({ ...DEFAULT_BUDGET, maxPaidCalls: 100, maxUsd: 0.02 });
    for (let i = 0; i < 4; i++) { expect(b.quote("paid", { usd: 0.005 })).toBe(true); b.spend("paid", { usd: 0.005 }); }
    expect(b.quote("paid", { usd: 0.005 })).toBe(false);
    expect(b.quote("paid", { usd: 0.0 })).toBe(true);
    const c = createBudget({ ...DEFAULT_BUDGET, maxPaidCalls: 1, maxUsd: 10 });
    c.spend("paid", { usd: 0.001 });
    expect(c.quote("paid", { usd: 0.001 })).toBe(false);
  });
  it("a parent ceiling refuses even when the run has room, and is charged by the child", () => {
    const parent = createBudget({ ...DEFAULT_BUDGET, maxPaidCalls: 1000, maxUsd: 0.01 });
    const a = createBudget({ ...DEFAULT_BUDGET, maxPaidCalls: 100, maxUsd: 0.5 }, undefined, parent);
    const b = createBudget({ ...DEFAULT_BUDGET, maxPaidCalls: 100, maxUsd: 0.5 }, undefined, parent);
    expect(a.quote("paid", { usd: 0.01 })).toBe(true); a.spend("paid", { usd: 0.01 });
    expect(b.quote("paid", { usd: 0.005 })).toBe(false);
    expect(parent.spent().paidUsd).toBeCloseTo(0.01, 9);
  });
  it("costUsd counts paid dollars with or without a model price", () => {
    const b = createBudget(DEFAULT_BUDGET); expect(b.costUsd()).toBeNull();
    b.spend("paid", { usd: 0.011 }); expect(b.costUsd()).toBeCloseTo(0.011, 9);
    const p = createBudget(DEFAULT_BUDGET, { inPerMTok: 1, outPerMTok: 1 }); p.spend("model", { inputTokens: 1_000_000, outputTokens: 0 }); p.spend("paid", { usd: 0.5 });
    expect(p.costUsd()).toBeCloseTo(1.5, 9);
  });
  it("defaults: 0.50 dollars a run and 150 paid calls; LISTENER_MAX_USD and LISTENER_MAX_PAID_CALLS come from env", () => {
    expect(DEFAULT_BUDGET.maxUsd).toBe(0.5);
    expect(DEFAULT_BUDGET.maxPaidCalls).toBe(150);
    expect(budgetFromEnv({ LISTENER_MAX_USD: "0.2", LISTENER_MAX_PAID_CALLS: "10" }).budget).toMatchObject({ maxUsd: 0.2, maxPaidCalls: 10 });
    expect(budgetFromEnv({ LISTENER_MAX_USD: "-1" }).budget.maxUsd).toBe(0.5);
  });

  it("warns (names only) when a budget variable is set but invalid, and keeps the default", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(budgetFromEnv({ LISTENER_MAX_USD: "$1" }).budget.maxUsd).toBe(0.5);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toBe("LISTENER_MAX_USD is not a number >= 0: default kept");
    budgetFromEnv({ LISTENER_MAX_USD: "" }); budgetFromEnv({});
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
