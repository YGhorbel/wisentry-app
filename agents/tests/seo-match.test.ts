import { describe, expect, it } from "vitest";
import { MATCH_METHOD, MATCH_THRESHOLD, brandTokens, matchQueries, normaliseText, overlapScore } from "../src/seo/match";

describe("normaliseText", () => {
  it("lowercases, strips punctuation, drops stopwords and brand tokens, and dedupes", () => {
    const brand = new Set(["acme"]);
    expect([...normaliseText("What's the BEST Acme CRM tool, for startups?! best", brand)].sort()).toEqual(["best", "crm", "startups", "tool"]);
  });
  it("keeps non-English words and numbers", () => {
    expect([...normaliseText("meilleur outil 2026", new Set())].sort()).toEqual(["2026", "meilleur", "outil"]);
  });
});

describe("brandTokens", () => {
  it("covers name, aliases, joined name and the domain stem", () => {
    const t = brandTokens([{ name: "Acme Cloud", aliases: ["AcmeHQ"], domains: ["https://www.acmecloud.io/pricing", "acme.co.uk"] }]);
    for (const w of ["acme", "cloud", "acmehq", "acmecloud"]) expect(t.has(w)).toBe(true);
    expect(t.has("io")).toBe(false);
    expect(t.has("uk")).toBe(false);
  });
});

describe("overlapScore", () => {
  it("is shared tokens divided by the smaller set", () => {
    expect(overlapScore(new Set(["a", "b"]), new Set(["a", "b", "c", "d"]))).toBe(1);
    expect(overlapScore(new Set(["a", "x"]), new Set(["a", "b", "c", "d"]))).toBe(0.5);
  });
  it("is 0 when either side is empty", () => {
    expect(overlapScore(new Set(), new Set(["a"]))).toBe(0);
    expect(overlapScore(new Set(["a"]), new Set())).toBe(0);
  });
});

describe("matchQueries", () => {
  const prompts = [
    { id: "prm_a", text: "What is the best CRM for small startups?" },
    { id: "prm_b", text: "Best project management tool for remote teams" },
  ];
  const opts = { brand: new Set(["acme"]) };
  it("uses the named constants", () => {
    expect(MATCH_METHOD).toBe("token_overlap_v1");
    expect(MATCH_THRESHOLD).toBe(0.5);
  });
  it("matches at the threshold and keeps what does not match", () => {
    const out = matchQueries([{ query: "best crm startups" }, { query: "acme best crm" }, { query: "banana bread recipe" }, { query: "remote tool" }, { query: "acme" }], prompts, opts);
    const by = Object.fromEntries(out.map((m) => [m.query, m]));
    expect(by["best crm startups"]).toMatchObject({ promptId: "prm_a", score: 1, matched: true, method: "token_overlap_v1" });
    expect(by["acme best crm"]).toMatchObject({ promptId: "prm_a", score: 1, matched: true });
    expect(by["remote tool"]).toMatchObject({ promptId: "prm_b", score: 1, matched: true });
    expect(by["banana bread recipe"]).toMatchObject({ matched: false, score: 0, method: "token_overlap_v1" });
    expect(by["banana bread recipe"]!.promptId).toBeUndefined();
    expect(by["acme"]).toMatchObject({ matched: false, score: 0 });
    expect(out).toHaveLength(5);
  });
  it("0.5 matches, just under does not; ties go to the lower prompt id", () => {
    const p = [{ id: "prm_z", text: "alpha beta gamma" }, { id: "prm_b", text: "alpha beta gamma" }];
    const [half, third] = matchQueries([{ query: "alpha xx" }, { query: "alpha xx yy zz" }], p, { brand: new Set() });
    expect(half).toMatchObject({ matched: true, score: 0.5, promptId: "prm_b" });
    expect(third).toMatchObject({ matched: false });
    expect(third!.score).toBeCloseTo(1 / 3, 5);
    expect(third!.promptId).toBeUndefined();
  });
  it("with no prompts every query is unmatched", () => {
    expect(matchQueries([{ query: "x y" }], [], opts)[0]).toMatchObject({ matched: false, score: 0 });
  });
});
