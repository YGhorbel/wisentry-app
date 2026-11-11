import { describe, expect, it } from "vitest";
import { DEFAULT_PRICES } from "../src/linkup/prices";
import { assertWithinCeiling, countSearches, estimateEnrichment, estimateRun, sumEstimates } from "../src/linkup/estimate";

describe("eval cost estimate", () => {
  it("counts searches: community queries go to the community type only", () => {
    const q = [{}, {}, { community: "r/x" }];
    expect(countSearches(q, ["forum", "community", "review", "news"])).toBe(2 * 4 + 1);
  });

  it("run estimate: searches plus fetches, the worst case capped by the run ceiling", () => {
    const e = estimateRun({ searches: 20, typicalFetches: 25, maxFetches: 100, maxUsd: 0.5, prices: DEFAULT_PRICES });
    expect(e.searchUsd).toBeCloseTo(0.1, 9);
    expect(e.typicalUsd).toBeCloseTo(0.1 + 25 * 0.0075, 9);
    expect(e.worstUsd).toBe(0.5); // 0.1 + 100 * 0.011 would pass the ceiling
    const small = estimateRun({ searches: 4, typicalFetches: 2, maxFetches: 10, maxUsd: 0.5, prices: DEFAULT_PRICES });
    expect(small.worstUsd).toBeCloseTo(4 * 0.005 + 10 * 0.011, 9); // a standard fetch plus a pro+JS retry per page
  });

  it("enrichment estimate per company: one search and up to three pro+JS fetches", () => {
    const e = estimateEnrichment(8, DEFAULT_PRICES);
    expect(e.worstUsd).toBeCloseTo(8 * (0.005 + 3 * 0.011), 9);
    expect(e.typicalUsd).toBeLessThan(e.worstUsd);
  });

  it("sums parts and refuses a plan above the eval ceiling", () => {
    const a = { searchUsd: 0, typicalUsd: 1, worstUsd: 2 }, b = { searchUsd: 0, typicalUsd: 0.5, worstUsd: 1.5 };
    const total = sumEstimates([a, b]);
    expect(total).toMatchObject({ typicalUsd: 1.5, worstUsd: 3.5 });
    expect(() => assertWithinCeiling(total, 3)).toThrow(/ceiling/);
    expect(() => assertWithinCeiling({ ...total, worstUsd: 3 }, 3)).not.toThrow();
  });
});
