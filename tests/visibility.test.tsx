import { describe, expect, it } from "vitest";
import { shareOfVoiceEntries, shareSlices } from "@/lib/dashboard/share-of-voice";
import {
  DEFAULT_PROMPT_ORDER,
  PROMPT_ORDER_OPTIONS,
  coercePromptOrder,
  orderPrompts,
  promptVisibilityRows,
  visibilityGrade,
  visibilityTotals,
  type OrderablePrompt,
} from "@/lib/dashboard/visibility";

const prompt = (value: string, overrides: Partial<OrderablePrompt> = {}): OrderablePrompt => ({
  value,
  brandMentionPct: 0,
  competitorMentionPct: 0,
  averageWeightedMentions: 0,
  ...overrides,
});
const values = (list: OrderablePrompt[]) => list.map((p) => p.value);

describe("prompt order", () => {
  const list = [
    prompt("cheap flights", { brandMentionPct: 50, averageWeightedMentions: 1 }),
    prompt("zero waste tips", { brandMentionPct: 10, averageWeightedMentions: 9 }),
    prompt("how to brew coffee", { brandMentionPct: 90 }),
    prompt("best running shoes", { brandMentionPct: 50, averageWeightedMentions: 1 }),
    prompt("affordable laptops", { brandMentionPct: 50, averageWeightedMentions: 3 }),
  ];

  it("coerces unknown values to default", () => {
    for (const option of PROMPT_ORDER_OPTIONS) expect(coercePromptOrder(option.value)).toBe(option.value);
    expect(coercePromptOrder("newest")).toBe(DEFAULT_PROMPT_ORDER);
    expect(coercePromptOrder(null)).toBe(DEFAULT_PROMPT_ORDER);
  });

  it("breaks brand ties by weighted mentions then A–Z, without mutating", () => {
    const copy = [...list];
    expect(values(orderPrompts(list, "brand-desc"))).toEqual([
      "how to brew coffee",
      "affordable laptops",
      "best running shoes",
      "cheap flights",
      "zero waste tips",
    ]);
    expect(list).toEqual(copy);
  });
});

describe("share of voice", () => {
  it("shares add up to 1 and are sorted by mentions", () => {
    const { entries } = shareOfVoiceEntries(30, "all");
    expect(entries.reduce((sum, e) => sum + e.share, 0)).toBeCloseTo(1, 5);
    for (let i = 1; i < entries.length; i++) expect(entries[i - 1].mentions).toBeGreaterThanOrEqual(entries[i].mentions);
    expect(entries.filter((e) => e.isBrand)).toHaveLength(1);
  });

  it("keeps the brand and buckets the long tail into Others", () => {
    const { entries } = shareOfVoiceEntries(30, "all");
    const slices = shareSlices(entries, 2);
    expect(slices.some((s) => s.emphasis)).toBe(true);
    expect(slices.at(-1)?.name).toBe("Others");
    expect(slices.reduce((sum, s) => sum + s.value, 0)).toBe(entries.reduce((sum, e) => sum + e.mentions, 0));
  });
});

describe("visibility rows", () => {
  it("builds a brand series plus up to three competitors per prompt", () => {
    const rows = promptVisibilityRows(30, "all");
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.series.filter((s) => s.isBrand)).toHaveLength(1);
      expect(row.series.length).toBeLessThanOrEqual(4);
      for (const s of row.series) expect(s.values).toHaveLength(30);
    }
  });

  it("rolls totals up from the visible rows", () => {
    const rows = promptVisibilityRows(30, "all");
    const totals = visibilityTotals(30, rows);
    expect(totals.prompts).toBe(rows.length);
    expect(totals.pct).toBeGreaterThan(0);
    expect(visibilityTotals(30, []).runs).toBe(0);
  });

  it("grades like the KPI cards", () => {
    expect(visibilityGrade(80)).toBe("good");
    expect(visibilityGrade(60)).toBe("fair");
    expect(visibilityGrade(20)).toBe("poor");
  });
});
