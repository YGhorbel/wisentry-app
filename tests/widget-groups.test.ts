import { describe, expect, it } from "vitest";
import { WIDGET_GROUPS, WIDGET_IDS, WIDGET_REGISTRY, widgetsInGroup, type WidgetGroupId } from "@/lib/dashboard/widget-registry";
import { STUDIO_SHOWABLE, isShowable } from "@/lib/studio/showable";
import { VISUALISE_WIDGETS } from "@/lib/studio/visualise";

/** D8.3 (#158): groups keep every choice at 15 options or fewer. Founder, 2026-11-18: 7 groups, persona-cards in its own group. */
describe("widget groups (H26, D8.3)", () => {
  const groupIds = WIDGET_GROUPS.map((g) => g.id);

  it("has 7 groups, at most 15, with unique ids and the founder labels", () => {
    expect(WIDGET_GROUPS).toHaveLength(7);
    expect(WIDGET_GROUPS.length).toBeLessThanOrEqual(15);
    expect(new Set(groupIds).size).toBe(groupIds.length);
    expect(WIDGET_GROUPS.map((g) => g.label)).toEqual([
      "Am I showing up?",
      "What do AI answers say?",
      "Who gets cited?",
      "What are engines searching?",
      "Google search",
      "What changed",
      "Who are my customers?",
    ]);
  });

  it("puts every one of the 34 widgets in exactly one known group", () => {
    expect(WIDGET_IDS).toHaveLength(34);
    for (const id of WIDGET_IDS) {
      const homes = WIDGET_GROUPS.filter((g) => widgetsInGroup(g.id).some((w) => w.id === id));
      expect(homes.map((g) => g.id), id).toEqual([WIDGET_REGISTRY[id].group]);
    }
    expect(WIDGET_GROUPS.reduce((n, g) => n + widgetsInGroup(g.id).length, 0)).toBe(34);
  });

  it("keeps each group between 1 and 15 widgets", () => {
    for (const g of WIDGET_GROUPS) {
      const n = widgetsInGroup(g.id).length;
      expect(n, g.id).toBeGreaterThanOrEqual(1);
      expect(n, g.id).toBeLessThanOrEqual(15);
    }
  });

  it("matches the founder grouping", () => {
    const ids = (g: WidgetGroupId) => widgetsInGroup(g).map((w) => w.id);
    expect(ids("changed")).toEqual(["cross", "emerging", "competitor-changes", "won-lost"]);
    expect(ids("customers")).toEqual(["persona-cards"]);
    expect(ids("showing-up")).toEqual(["kpis", "landscape", "visibility", "share", "prompt-visibility", "sov-leaderboard"]);
    expect(ids("ai-answers")).toEqual(["sentiment", "sentiment-by-model", "responses", "sentiment-quotes"]);
    expect(ids("cited")).toHaveLength(8);
    expect(ids("engines")).toEqual(["fanout", "fanout-prompts", "top-queries", "query-words"]);
    expect(ids("google")).toHaveLength(7);
  });

  it("gives each group a lead question", () => {
    for (const g of WIDGET_GROUPS) expect(g.question, g.id).toMatch(/\?$/);
  });

  it("leaves page categories alone: persona-cards and competitor-changes stay overview", () => {
    expect(WIDGET_REGISTRY["persona-cards"].category).toBe("overview");
    expect(WIDGET_REGISTRY["competitor-changes"].category).toBe("overview");
  });
});

describe("STUDIO_SHOWABLE (D8.1)", () => {
  it("is share, visibility and sentiment, at most 15, all drawable by visualise()", () => {
    expect([...STUDIO_SHOWABLE]).toEqual(["share", "visibility", "sentiment", "competitor-changes"]);
    expect(STUDIO_SHOWABLE.length).toBeLessThanOrEqual(15);
    for (const id of STUDIO_SHOWABLE) expect((VISUALISE_WIDGETS as readonly string[]).includes(id), id).toBe(true);
  });

  it("isShowable is true only for those ids", () => {
    expect(isShowable("share")).toBe(true);
    expect(isShowable("persona-cards")).toBe(false);
    expect(isShowable("citations")).toBe(false);
    expect(isShowable("nope")).toBe(false);
    expect(isShowable(42)).toBe(false);
  });
});
