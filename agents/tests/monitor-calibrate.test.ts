import { describe, expect, it } from "vitest";
import { CALIBRATION_BARS, collectSamples, percentiles, pickThreshold, scoreThresholds } from "../src/monitor/calibrate";

const unit = (angle: number): number[] => [Math.cos(angle), Math.sin(angle)];
const group = (niche: string, name: string, base: number, spread: number, n = 6) => ({ niche, name, vectors: Array.from({ length: n }, (_, i) => unit(base + (i - n / 2) * spread)) });

describe("theme threshold calibration (pure scoring)", () => {
  it("the bars are the ones written before the first run", () => { expect(CALIBRATION_BARS).toEqual({ recall: 0.9, falseJoin: 0.02, minSameSamples: 60 }); });
  it("tight groups far apart pass, and the chosen value is the highest that keeps recall", () => {
    const groups = [group("n", "a", 0, 0.05, 24), group("n", "b", 1.5, 0.05, 24), group("m", "c", 3, 0.05, 24)];
    const s = collectSamples(groups, [{ niche: "n", vector: unit(0.75) }]);
    expect(s.same).toHaveLength(72);
    const v = pickThreshold(scoreThresholds(s), s.same.length);
    expect(v.passed).toBe(true);
    expect(v.chosen).toBe(0.85);
  });
  it("groups that overlap fail on false joins and the verdict says so, without choosing for us", () => {
    const groups = [group("n", "a", 0, 0.3, 40), group("n", "b", 0.5, 0.3, 40)];
    const s = collectSamples(groups, []);
    const v = pickThreshold(scoreThresholds(s), s.same.length);
    expect(v.passed).toBe(false);
    expect(v.reason).toMatch(/false joins|no candidate/);
  });
  it("too few samples is not a result", () => {
    const s = collectSamples([group("n", "a", 0, 0.05, 5)], []);
    expect(pickThreshold(scoreThresholds(s), s.same.length)).toMatchObject({ passed: false, reason: expect.stringMatching(/same-topic samples/) });
  });
  it("only groups of the same niche count as other topics, and a group under three items is left out", () => {
    const s = collectSamples([group("n", "a", 0, 0.05, 8), group("n", "c", 1, 0.05, 8), group("m", "b", 0.1, 0.05, 8), group("n", "tiny", 2, 0.05, 2)], []);
    expect(s.same).toHaveLength(24);
    expect(s.other).toHaveLength(16); // a against c and c against a; b is another niche, tiny is too small
  });
  it("percentiles", () => { expect(percentiles([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [0.1, 0.5])).toEqual({ p10: 2, p50: 6 }); });
});
