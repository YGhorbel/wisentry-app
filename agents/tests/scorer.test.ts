import { describe, expect, it } from "vitest";
import { scoreAnswer } from "../src/mastra/scorers/answer-shape";

describe("scoreAnswer (deterministic)", () => {
  it("scores 1 for a short non-empty answer", () => expect(scoreAnswer("Hello there")).toBe(1));
  it("scores 0 for empty or whitespace", () => {
    expect(scoreAnswer("")).toBe(0);
    expect(scoreAnswer("   \n")).toBe(0);
  });
  it("scores 0 for an over-long answer", () => expect(scoreAnswer("a".repeat(2001))).toBe(0));
});
