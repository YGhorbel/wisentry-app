import { describe, expect, it } from "vitest";
import fixture from "../fixtures/monitor/vis-cells.json";
import { THRESHOLDS } from "../src/monitor/thresholds";
import { evaluateVisibility, visibilityOf, windowSum, type EntityRef } from "../src/monitor/vis-rules";
import type { DailyCell } from "../src/visibility/types";

const cells = fixture.cells as DailyCell[];
const entities = fixture.entities as EntityRef[];

describe("visibility window maths", () => {
  it("matches the independently computed 7-day numbers in the shared fixture", () => {
    for (const c of fixture.checks) expect(visibilityOf(windowSum(cells, c.entityId, c.day)), `${c.entityId} ${c.day}`).toBe(c.visibility);
  });
  it("a window with no answers is null, never 0", () => { expect(visibilityOf(windowSum(cells, "ent_brand", "2026-10-31"))).toBeNull(); });
});

describe("visibility rules (bars: -10 points, 20 answers; competitor 3 mentions over 2 prompts)", () => {
  it("raises a drop when the brand fell by 40 points from one week to the next", () => {
    const r = evaluateVisibility(cells, entities, "2026-11-21", THRESHOLDS);
    expect(r).toEqual([{ rule: "visibility_drop", subjectId: "ent_brand", before: { visibility: 0.6, answers: 70 }, after: { visibility: 0.2, answers: 70 } }]);
  });
  it("raises nothing while the numbers hold", () => { expect(evaluateVisibility(cells, entities, "2026-11-14", THRESHOLDS)).toEqual([]); });
  it("raises a competitor that had no mentions last week and now has 28 over two prompts", () => {
    const r = evaluateVisibility(cells, entities, "2026-11-28", THRESHOLDS).filter((x) => x.rule === "competitor_entered");
    expect(r).toEqual([{ rule: "competitor_entered", subjectId: "ent_rival", before: { mentioned: 0, answers: 70 }, after: { mentioned: 28, prompts: 2, answers: 70 } }]);
  });
  it("needs 20 answers in both windows", () => {
    expect(evaluateVisibility(cells, entities, "2026-11-21", { ...THRESHOLDS, visibilityMinAnswers: 71 })).toEqual([]);
  });
  it("a drop smaller than 10 points is quiet", () => {
    expect(evaluateVisibility(cells, entities, "2026-11-21", { ...THRESHOLDS, visibilityDropPoints: 41 })).toEqual([]);
  });
  it("a competitor with no history to compare with is not 'new'", () => {
    const young = cells.filter((c) => c.entityId !== "ent_rival" || c.day >= "2026-11-22");
    expect(evaluateVisibility(young, entities, "2026-11-28", THRESHOLDS).filter((x) => x.rule === "competitor_entered")).toEqual([]);
  });
  it("three mentions on one prompt is not enough: it needs two prompts", () => {
    const one = cells.map((c) => (c.entityId === "ent_rival" && c.promptId === "p2" ? { ...c, mentioned: 0 } : c));
    expect(evaluateVisibility(one, entities, "2026-11-28", THRESHOLDS).filter((x) => x.rule === "competitor_entered")).toEqual([]);
  });
  it("a disabled competitor and a missing brand are skipped", () => {
    const off = entities.map((e) => (e.id === "ent_rival" ? { ...e, enabled: false } : e));
    expect(evaluateVisibility(cells, off, "2026-11-28", THRESHOLDS).filter((x) => x.rule === "competitor_entered")).toEqual([]);
    expect(evaluateVisibility(cells, entities.filter((e) => e.kind !== "brand"), "2026-11-21", THRESHOLDS)).toEqual([]);
  });
});
