import { describe, expect, it } from "vitest";
import { ABSTAIN_DEFAULTS, abstainMinSim, shouldAbstain } from "../src/answer/abstain";
import type { EvidenceItem, SearchResult } from "../src/insights/search";
import { WITHHELD } from "../src/insights/search";
import { localSpace } from "../src/ledger/local-embed";
import { MONITOR_DEFAULTS } from "../src/monitor/themes";

const item = (n: number, score?: number, quote = "a quote"): EvidenceItem => ({ id: `ev_${String(n).padStart(20, "0")}`, quote, kind: "observed", ...(score !== undefined ? { score } : {}) });
const result = (items: EvidenceItem[], over: Partial<SearchResult> = {}): SearchResult => ({ items, semantic: true, withheld: 0, ...over });
const o = { k: 3, minSim: 0.75 };

describe("shouldAbstain", () => {
  it("abstains with too_few_rows below k rows at or over the floor", () => {
    expect(shouldAbstain(result([item(1, 0.9), item(2, 0.8), item(3, 0.74)]), o)).toBe("too_few_rows");
    expect(shouldAbstain(result([]), o)).toBe("too_few_rows");
  });
  it("answers with exactly k rows at the floor", () => {
    expect(shouldAbstain(result([item(1, 0.75), item(2, 0.75), item(3, 0.75)]), o)).toBeNull();
    expect(shouldAbstain(result([item(1, 0.99), item(2, 0.8), item(3, 0.76), item(4, 0.1)]), o)).toBeNull();
  });
  it("never counts an item without a score", () => {
    expect(shouldAbstain(result([item(1), item(2), item(3), item(4, 0.9)]), o)).toBe("too_few_rows");
  });
  it("never counts a withheld quote as evidence", () => {
    expect(shouldAbstain(result([item(1, 0.9), item(2, 0.9), item(3, 0.9, WITHHELD)], { withheld: 1 }), o)).toBe("too_few_rows");
  });
  it("gives no_embedder when no embedder was set", () => {
    expect(shouldAbstain(result([item(1), item(2), item(3)], { semantic: false, note: "no_embedder" }), o)).toBe("no_embedder");
  });
  it.each(["embed_refused", "embed_failed"] as const)("gives not_semantic on %s", (note) => {
    expect(shouldAbstain(result([item(1), item(2), item(3)], { semantic: false, note }), o)).toBe("not_semantic");
  });
  it("treats a filter-only search as not enough, even with many rows", () => {
    expect(shouldAbstain(result([item(1), item(2), item(3), item(4)], { semantic: false }), o)).toBe("not_semantic");
  });
  it("refuses a k below 1 or a floor outside 0..1", () => {
    expect(() => shouldAbstain(result([]), { k: 0, minSim: 0.5 })).toThrow();
    expect(() => shouldAbstain(result([]), { k: 3, minSim: 1.5 })).toThrow();
  });
  it("defaults k to 3", () => {
    expect(ABSTAIN_DEFAULTS.k).toBe(3);
  });
});

describe("abstainMinSim", () => {
  it("reads ANSWER_MIN_SIM when set", () => {
    expect(abstainMinSim({ ANSWER_MIN_SIM: "0.42" })).toBe(0.42);
    expect(abstainMinSim({ ANSWER_MIN_SIM: " .5 " })).toBe(0.5);
  });
  it.each(["0", "1", "NaN", "-0.2", "abc", "0.5x"])("throws on %s", (v) => {
    expect(() => abstainMinSim({ ANSWER_MIN_SIM: v })).toThrow(/ANSWER_MIN_SIM must be a number between 0 and 1/);
  });
  it("falls back to the monitor match threshold when unset or blank", () => {
    expect(abstainMinSim({})).toBe(MONITOR_DEFAULTS.matchSim);
    expect(abstainMinSim({ ANSWER_MIN_SIM: "  " })).toBe(MONITOR_DEFAULTS.matchSim);
    expect(abstainMinSim({ MONITOR_THEME_MATCH_SIM: "0.7" })).toBe(0.7);
  });
  it("uses the local embedder's setting in its space", () => {
    expect(abstainMinSim({ LOCAL_EMBED_MATCH_SIM: "0.61", MONITOR_THEME_MATCH_SIM: "0.7" }, localSpace())).toBe(0.61);
  });
});
