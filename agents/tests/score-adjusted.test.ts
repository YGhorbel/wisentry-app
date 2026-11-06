import { describe, expect, it } from "vitest";
import { keywordCoverage, scoreAdjusted, type AdjustedJudge } from "../src/brief/score-adjusted";
import { emptyBrief, missing, type Extraction } from "../src/brief/schema";
import { termsMatch } from "../src/brief/support";

const exp = (o: Partial<Extraction> = {}): Extraction => ({ product: missing(), oneLiner: missing(), audience: missing(), problem: missing(), competitors: missing(), keywords: missing(), countries: missing(), ...o });
const list = (value: string[]) => ({ status: "observed" as const, value, quote: value[0] ?? "x" });
const text = (value: string) => ({ status: "observed" as const, value, quote: value });
const brief = (o: Record<string, unknown> = {}) => ({ ...emptyBrief({ projectId: "p", createdBy: "site" }), ...o });
const PAGE = "Best budgeting app. Free trial for new users. Make a plan, reduce money stress and get good at money. YNAB helps you budget.";
const judge = (kw = true, one = { supported: true, contradicts: false }): AdjustedJudge & { calls: { kw: number; one: number } } => {
  const calls = { kw: 0, one: 0 };
  return {
    calls,
    keywordFit: async (i) => (calls.kw += i.length, i.map(() => ({ evidence: "kw judge", ok: kw }))),
    oneLinerFit: async (i) => (calls.one += i.length, i.map(() => ({ evidence: "one judge", ...one }))),
  };
};

describe("termsMatch / keywordCoverage", () => {
  it("matches inflections and contained terms", () => {
    expect(termsMatch("budget app", "budgeting app")).toBe(true);
    expect(termsMatch("free trial", "a free trial")).toBe(true);
    expect(termsMatch("budgeting app", "dog treats")).toBe(false);
  });
  it("is the share of expected items covered by the extracted list", () => {
    expect(keywordCoverage(["budget app", "free trial"], ["budgeting app", "free trial", "money stress"])).toBeCloseTo(2 / 3);
    expect(keywordCoverage([], ["x1234"])).toBe(0);
  });
});

describe("scoreAdjusted: keywords scored against the whole page", () => {
  const e = exp({ keywords: list(["budgeting app", "free trial", "money stress", "make a plan", "get good at money"]) });
  it("is correct without the judge when coverage reaches one third and items are on the page", async () => {
    const j = judge();
    const r = await scoreAdjusted(e, brief({ keywords: list(["budgeting app", "free trial"]) }), PAGE, j, { keywords: "wrong", oneLiner: "correct" });
    expect(r.perField.keywords).toBe("correct");
    expect(j.calls.kw).toBe(0);
    expect(r.flips).toHaveLength(1);
    expect(r.flips[0]).toMatchObject({ field: "keywords", raw: "wrong", adjusted: "correct" });
  });
  it("asks the judge when coverage is too low, and follows it", async () => {
    const lowCoverage = brief({ keywords: list(["budget", "users"]) });
    expect((await scoreAdjusted(e, lowCoverage, PAGE, judge(true), { keywords: "wrong", oneLiner: "correct" })).perField.keywords).toBe("correct");
    expect((await scoreAdjusted(e, lowCoverage, PAGE, judge(false), { keywords: "wrong", oneLiner: "correct" })).perField.keywords).toBe("wrong");
  });
  it("never lets the judge rescue items that are not on the page", async () => {
    const j = judge(true);
    const r = await scoreAdjusted(e, brief({ keywords: list(["organic quinoa", "vegan protein"]) }), PAGE, j, { keywords: "wrong", oneLiner: "correct" });
    expect(r.perField.keywords).toBe("wrong");
    expect(j.calls.kw).toBe(0);
  });
  it("does not count the suggester's inferred keywords as extraction", async () => {
    const inferred = { status: "inferred" as const, value: ["budgeting"], confidence: 0.5 };
    expect((await scoreAdjusted(exp(), brief({ keywords: inferred }), PAGE, judge(), { keywords: "extra", oneLiner: "correct" })).perField.keywords).toBe("correct");
    expect((await scoreAdjusted(e, brief({ keywords: inferred }), PAGE, judge(), { keywords: "wrong", oneLiner: "correct" })).perField.keywords).toBe("miss");
  });
  it("reports 25%, one third and 50% thresholds as deterministic-only sensitivity", async () => {
    // got covers exactly 2 of 5 expected (40%): passes 25% and one third, fails 50%.
    const r = await scoreAdjusted(e, brief({ keywords: list(["budgeting app", "free trial"]) }), PAGE, judge(), { keywords: "wrong", oneLiner: "correct" });
    expect(r.sensitivity).toEqual({ t25: "correct", t33: "correct", t50: "wrong" });
  });
});

describe("scoreAdjusted: one-liner judged for support, not paraphrase", () => {
  const e = exp({ oneLiner: text("A budgeting app that helps you get good at money") });
  it("is correct when the page supports it and it does not contradict the key", async () => {
    const r = await scoreAdjusted(e, brief({ oneLiner: text("Best Budgeting App") }), PAGE, judge(true, { supported: true, contradicts: false }), { keywords: "correct", oneLiner: "wrong" });
    expect(r.perField.oneLiner).toBe("correct");
    expect(r.flips[0]).toMatchObject({ field: "oneLiner", raw: "wrong", adjusted: "correct", evidence: "one judge" });
  });
  it("is wrong when unsupported or contradicting", async () => {
    const b = brief({ oneLiner: text("Best Budgeting App") });
    expect((await scoreAdjusted(e, b, PAGE, judge(true, { supported: false, contradicts: false }), { keywords: "correct", oneLiner: "wrong" })).perField.oneLiner).toBe("wrong");
    expect((await scoreAdjusted(e, b, PAGE, judge(true, { supported: true, contradicts: true }), { keywords: "correct", oneLiner: "wrong" })).perField.oneLiner).toBe("wrong");
  });
  it("leaves miss, extra and both-missing exactly as the raw rules had them", async () => {
    const j = judge();
    expect((await scoreAdjusted(e, brief(), PAGE, j, { keywords: "correct", oneLiner: "miss" })).perField.oneLiner).toBe("miss");
    expect((await scoreAdjusted(exp(), brief({ oneLiner: text("Best Budgeting App") }), PAGE, j, { keywords: "correct", oneLiner: "extra" })).perField.oneLiner).toBe("extra");
    expect((await scoreAdjusted(exp(), brief(), PAGE, j, { keywords: "correct", oneLiner: "correct" })).perField.oneLiner).toBe("correct");
    expect(j.calls.one).toBe(0);
  });
  it("lists no flip when the verdict did not change", async () => {
    const r = await scoreAdjusted(e, brief({ oneLiner: text("Best Budgeting App") }), PAGE, judge(), { keywords: "correct", oneLiner: "correct" });
    expect(r.flips).toEqual([]);
  });
});
