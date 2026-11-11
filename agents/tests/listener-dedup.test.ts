import { describe, expect, it } from "vitest";
import { NEAR_DUP_BITS, hamming, isViral, matchesNegative, simhash64 } from "../src/listener/dedup";

const A = "I am switching from my old expense tracker because it is too slow and it crashes every time I add a receipt. Which budget app do you use for tracking monthly spending with a partner? I want shared categories, simple charts and reminders when a bill is due, and it must work on both phone and laptop without a subscription that costs a fortune every single month.";
const B = A.replace("old expense tracker", "old expenses tracker");
const C = "My dog keeps chewing the cables behind the television and I would like a collar that vibrates gently to distract him, does anybody have experience with the ones sold in pet shops, and do they hurt the animal in any way at all, because I really do not want that.";

describe("simhash64", () => {
  it("is 16 hex chars and deterministic", () => { expect(simhash64(A)).toMatch(/^[0-9a-f]{16}$/); expect(simhash64(A)).toBe(simhash64(A)); });
  it("a reworded cross-post is within the near-duplicate threshold", () => expect(hamming(simhash64(A), simhash64(B))).toBeLessThanOrEqual(NEAR_DUP_BITS));
  it("unrelated posts are far apart", () => expect(hamming(simhash64(A), simhash64(C))).toBeGreaterThan(16));
  it("ignores case and punctuation", () => expect(simhash64(A.toUpperCase())).toBe(simhash64(A.replace(/[.,?]/g, ""))));
});

describe("isViral", () => {
  it("by comments, by score and by cross-community spread", () => {
    expect(isViral({ engagement: { comments: 4200 }, communitiesSeen: 1 })).toBe(true);
    expect(isViral({ engagement: { score: 9000 }, communitiesSeen: 1 })).toBe(true);
    expect(isViral({ engagement: { comments: 5 }, communitiesSeen: 3 })).toBe(true);
    expect(isViral({ engagement: { comments: 5, score: 10 }, communitiesSeen: 1 })).toBe(false);
    expect(isViral({ communitiesSeen: 1 })).toBe(false);
  });
});

describe("matchesNegative", () => {
  it("reports the rule name only, never the phrase", () => {
    expect(matchesNegative("DM me for a promo", ["dm me"], ["dm me"])).toBe("self_promotion");
    expect(matchesNegative("a mint chocolate app", ["mint chocolate"], ["dm me"])).toBe("negative_keyword");
    expect(matchesNegative("a plain budget app", ["mint chocolate"], ["dm me"])).toBeUndefined();
  });
  it("matches case-insensitively and after NFKC", () => expect(matchesNegative("ＤＭ ME now", [], ["dm me"])).toBe("self_promotion"));
});
