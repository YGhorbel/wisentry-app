import { describe, expect, it } from "vitest";
import { emptyBrief, type Brief } from "../src/brief/schema";
import { SELF_PROMO_NEGATIVES, buildQueries } from "../src/listener/query";

const f = <T,>(value: T) => ({ status: "observed" as const, value, quote: "q" });
function brief(over: Partial<Brief> = {}): Brief {
  return {
    ...emptyBrief({ projectId: "test-listener-q", createdBy: "site" }),
    product: f("Acme Ledger"),
    competitors: f(["Rivalbook"]),
    keywords: f(["track spending", "budget planner", "split bills with roommates", "very long keyword phrase that goes on"]),
    targetCommunities: f(["r/personalfinance", "budgetfan"]),
    negativeKeywords: f(["Mint Chocolate"]),
    ...over,
  };
}

describe("buildQueries", () => {
  it("every query has 2 to 4 words", () => {
    const { queries } = buildQueries(brief());
    expect(queries.length).toBeGreaterThan(0);
    for (const q of queries) { const n = q.text.split(/\s+/).length; expect(n, q.text).toBeGreaterThanOrEqual(2); expect(n, q.text).toBeLessThanOrEqual(4); }
  });
  it("never contains the product or a competitor name", () => {
    const { queries } = buildQueries(brief({ keywords: f(["acme ledger", "rivalbook alternative", "track spending"]) }));
    for (const q of queries) expect(q.text).not.toMatch(/acme|rivalbook/i);
    expect(queries.some((q) => /track spending/.test(q.text))).toBe(true);
  });
  it("first-person question templates are marked pain, plain keywords mention", () => {
    const { queries } = buildQueries(brief({ keywords: f(["track spending"]) }));
    expect(queries.find((q) => q.text === "track spending")?.intent).toBe("mention");
    expect(queries.find((q) => q.text.startsWith("anyone tried"))?.intent).toBe("pain");
  });
  it("communities scope queries instead of appearing in the text", () => {
    const { queries } = buildQueries(brief());
    expect(queries.some((q) => q.community === "r/personalfinance")).toBe(true);
    expect(queries.some((q) => q.community === "r/budgetfan")).toBe(true);
    for (const q of queries) expect(q.text).not.toMatch(/personalfinance|budgetfan/);
  });
  it("ignores missing fields and gives no queries for an empty brief", () => {
    expect(buildQueries(emptyBrief({ projectId: "p", createdBy: "site" })).queries).toEqual([]);
    expect(buildQueries(brief({ keywords: { status: "missing" } })).queries).toEqual([]);
  });
  it("perSource is clamped to 5..10 and applies per community", () => {
    const many = brief({ keywords: f(Array.from({ length: 30 }, (_, i) => `word${i} thing`)), targetCommunities: { status: "missing" } });
    expect(buildQueries(many, { perSource: 1 }).queries).toHaveLength(5);
    expect(buildQueries(many, { perSource: 99 }).queries).toHaveLength(10);
  });
  it("negatives include the self-promotion list and the brief negatives, lowercased", () => {
    const { negatives } = buildQueries(brief());
    for (const n of SELF_PROMO_NEGATIVES) expect(negatives).toContain(n);
    expect(negatives).toContain("mint chocolate");
  });
  it("hash is stable and distinguishes communities", () => {
    const a = buildQueries(brief()).queries, b = buildQueries(brief()).queries;
    expect(a.map((q) => q.hash)).toEqual(b.map((q) => q.hash));
    expect(new Set(a.map((q) => q.hash)).size).toBe(a.length);
  });
  it("dedupes case-insensitively", () => {
    const { queries } = buildQueries(brief({ keywords: f(["Track Spending", "track spending"]), targetCommunities: { status: "missing" } }));
    expect(new Set(queries.map((q) => q.text.toLowerCase())).size).toBe(queries.length);
  });
});
