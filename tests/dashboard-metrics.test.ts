import { describe, expect, it } from "vitest";
import { buildMentions, rangeDays, trailingMetric, type Cell, type Rollups } from "@/lib/dashboard/source/compute";

const cell = (o: Partial<Cell> & Pick<Cell, "day" | "engineId" | "promptId" | "entityId">): Cell => ({ answers: 0, mentioned: 0, positionSum: 0, positioned: 0, positive: 0, neutral: 0, mixed: 0, negative: 0, ...o });
const R: Rollups = {
  today: "2026-11-11", engines: ["chatgpt", "claude"], lastRunAt: "2026-11-10T07:05:00.000Z",
  entities: [
    { id: "b", kind: "brand", name: "Lumen", domains: ["lumen.example"], enabled: true },
    { id: "r", kind: "competitor", name: "Halo", domains: [], enabled: true },
  ],
  prompts: [{ id: "p1", text: "best serum", tags: ["serum"], enabled: true }, { id: "p2", text: "serum for me", tags: [], enabled: true }, { id: "p3", text: "off", tags: [], enabled: false }],
  cells: [
    cell({ day: "2026-11-09", engineId: "chatgpt", promptId: "p1", entityId: "b", answers: 2, mentioned: 1, positive: 1, positionSum: 1, positioned: 1 }),
    cell({ day: "2026-11-09", engineId: "chatgpt", promptId: "p1", entityId: "r", answers: 2, mentioned: 2, neutral: 1, negative: 1, positionSum: 3, positioned: 2 }),
    cell({ day: "2026-11-09", engineId: "claude", promptId: "p1", entityId: "b", answers: 1 }),
    cell({ day: "2026-11-09", engineId: "claude", promptId: "p1", entityId: "r", answers: 1, mentioned: 1, neutral: 1, positionSum: 1, positioned: 1 }),
    cell({ day: "2026-11-10", engineId: "chatgpt", promptId: "p2", entityId: "b", answers: 1, mentioned: 1, mixed: 1, positionSum: 2, positioned: 1 }),
    cell({ day: "2026-11-10", engineId: "chatgpt", promptId: "p2", entityId: "r", answers: 1 }),
  ],
};
const brand = (v: ReturnType<typeof buildMentions>) => { if (v.status !== "ok") throw new Error(v.status); return v.data.snapshot.companies.find((c) => c.isBrand)!; };
const rival = (v: ReturnType<typeof buildMentions>) => { if (v.status !== "ok") throw new Error(v.status); return v.data.snapshot.companies.find((c) => !c.isBrand)!; };

describe("metrics over a range", () => {
  const v = buildMentions(R, 7, "all");
  it("visibility = answers mentioning the entity / answers in scope", () => {
    expect(brand(v).totals.visibility).toBeCloseTo(0.5, 6);
    expect(rival(v).totals.visibility).toBeCloseTo(0.75, 6);
  });
  it("share of voice = its mentions / all tracked entities' mentions", () => {
    expect(brand(v).totals.share).toBeCloseTo(0.4, 6);
    expect(rival(v).totals.share).toBeCloseTo(0.6, 6);
  });
  it("sentiment = (positive + 0.5 x (neutral + mixed)) / mentions", () => {
    expect(brand(v).totals.sentiment).toBeCloseTo(0.75, 6);
    expect(rival(v).totals.sentiment).toBeCloseTo(1 / 3, 6);
  });
  it("position = mean position over mentions (lower is better)", () => {
    expect(brand(v).totals.position).toBeCloseTo(1.5, 6);
    expect(rival(v).totals.position).toBeCloseTo(4 / 3, 6);
  });
  it("a model filter pools only that engine's answers", () => {
    const c = buildMentions(R, 7, "chatgpt");
    expect(brand(c).totals.visibility).toBeCloseTo(2 / 3, 6);
    expect(brand(c).totals.share).toBeCloseTo(0.5, 6);
  });
  it("per-model totals sit on each company", () => {
    expect(brand(v).byModel.chatgpt.visibility).toBeCloseTo(2 / 3, 6);
    expect(brand(v).byModel.claude.visibility).toBe(0);
    expect(brand(v).byModel.gemini.visibility).toBe(0); // no data for that engine: zeros, the types have no empty value
  });
  it("counts runs as the brand's judged answers and totals as enabled prompts", () => {
    if (v.status !== "ok") throw new Error();
    expect(v.data.snapshot.totalRuns).toBe(4);
    expect(v.data.snapshot.totalPrompts).toBe(2);
    expect(v.data.snapshot.lastUpdatedAt).toBe("2026-11-10T07:05:00.000Z");
  });
});

describe("daily series", () => {
  it("a window with no answers is null, never 0", () => {
    expect(trailingMetric(R.cells, "b", "2026-11-05", "visibility")).toBeNull();
    expect(trailingMetric(R.cells, "b", "2026-11-09", "visibility")).toBeCloseTo(1 / 3, 6);
  });
  it("uses the trailing 7 days", () => {
    expect(trailingMetric(R.cells, "b", "2026-11-10", "visibility")).toBeCloseTo(0.5, 6);
    expect(trailingMetric(R.cells, "b", "2026-11-15", "visibility")).toBeCloseTo(0.5, 6); // 11-09 and 11-10 are within 6 days of 11-15
    expect(trailingMetric(R.cells, "b", "2026-11-16", "visibility")).toBeCloseTo(1, 6); // only 11-10 is within 6 days: 1 of 1
  });
  it("starts on the first day with data and does not invent earlier points", () => {
    const v = buildMentions(R, 7, "all");
    if (v.status !== "ok") throw new Error();
    expect(v.data.snapshot.dates).toEqual(["2026-11-09", "2026-11-10", "2026-11-11"]);
    expect(brand(v).series.visibility).toHaveLength(3);
    expect(brand(v).series.visibility[0]).toBeCloseTo(1 / 3, 6);
    expect(brand(v).series.visibility[2]).toBeCloseTo(0.5, 6);
    expect(v.data.snapshot.cards.visibility.value).toBeCloseTo(0.5, 6);
    expect(v.data.snapshot.cards.visibility.change).toBeCloseTo(0.5 - 1 / 3, 6);
  });
  it("carries the last value across a gap in the data", () => {
    const sparse: Rollups = { ...R, today: "2026-11-30", cells: [cell({ day: "2026-11-10", engineId: "chatgpt", promptId: "p1", entityId: "b", answers: 1, mentioned: 1, positive: 1, positionSum: 1, positioned: 1 })] };
    const v = buildMentions(sparse, 30, "all");
    if (v.status !== "ok") throw new Error();
    const s = brand(v).series.visibility;
    expect(v.data.snapshot.dates[0]).toBe("2026-11-10");
    expect(s.every((x) => x === 1)).toBe(true); // 11-17 onwards has no answers in its window: the last value is carried
    expect(v.data.snapshot.dates.at(-1)).toBe("2026-11-30");
  });
  it("lists the last N days ending today", () => {
    expect(rangeDays("2026-11-11", 3)).toEqual(["2026-11-09", "2026-11-10", "2026-11-11"]);
  });
});

describe("empty and edge cases", () => {
  it("reports no runs when no cell falls in the range", () => {
    expect(buildMentions({ ...R, cells: [] }, 30, "all")).toEqual({ status: "empty", reason: "no_runs" });
    expect(buildMentions({ ...R, today: "2027-01-01" }, 7, "all")).toEqual({ status: "empty", reason: "no_runs" });
  });
  it("reports no brand when none is tracked", () => {
    expect(buildMentions({ ...R, entities: R.entities.filter((e) => e.kind !== "brand") }, 30, "all")).toEqual({ status: "empty", reason: "no_brand" });
  });
  it("a brand that is never mentioned has zero visibility and zero sentiment and position, not NaN", () => {
    const none: Rollups = { ...R, cells: [cell({ day: "2026-11-10", engineId: "chatgpt", promptId: "p1", entityId: "b", answers: 3 }), cell({ day: "2026-11-10", engineId: "chatgpt", promptId: "p1", entityId: "r", answers: 3, mentioned: 3, neutral: 3, positionSum: 3, positioned: 3 })] };
    const v = buildMentions(none, 7, "all");
    expect(brand(v).totals).toEqual({ visibility: 0, share: 0, sentiment: 0, position: 0 });
    for (const m of ["visibility", "share", "sentiment", "position"] as const) expect(brand(v).series[m].every((x) => Number.isFinite(x))).toBe(true);
  });
  it("leaves out disabled competitors", () => {
    const v = buildMentions({ ...R, entities: [...R.entities, { id: "x", kind: "competitor", name: "Off", domains: [], enabled: false }] }, 7, "all");
    if (v.status !== "ok") throw new Error();
    expect(v.data.snapshot.companies.map((c) => c.name)).toEqual(["Lumen", "Halo"]);
  });
});

describe("prompt rows and share entries", () => {
  const v = buildMentions(R, 7, "all");
  it("makes a visibility row per enabled prompt that has data, with the brand and top competitors", () => {
    if (v.status !== "ok") throw new Error();
    const rows = v.data.promptRows;
    expect(rows.map((r) => r.value).sort()).toEqual(["best serum", "serum for me"]);
    const p1 = rows.find((r) => r.id === "p1")!;
    expect(p1.series.map((s) => s.name).sort()).toEqual(["Halo", "Lumen"]);
    expect(p1.series.find((s) => s.isBrand)?.values.at(-1)).toBe(33); // 1 of 3 answers on p1 mention Lumen
    expect(p1.brandMentionPct).toBe(33);
    expect(p1.competitorMentionPct).toBe(100);
    expect(p1.mentions).toBe(1);
    expect(p1.tags).toEqual(["serum"]);
    expect(p1.averageWeightedMentions).toBeCloseTo(0.33 * 2 + 1, 6);
  });
  it("lists all prompts with fractions, mentions and per-model visibility", () => {
    if (v.status !== "ok") throw new Error();
    const p1 = v.data.prompts.find((p) => p.id === "p1")!;
    expect(p1).toMatchObject({ text: "best serum", enabled: true, mentions: 1 });
    expect(p1.visibility).toBeCloseTo(1 / 3, 6);
    expect(p1.byModel.chatgpt).toBeCloseTo(0.5, 6);
    expect(p1.byModel.claude).toBe(0);
    expect(v.data.prompts.find((p) => p.id === "p3")?.enabled).toBe(false);
  });
  it("builds share entries sorted by mentions with prompts where each was named", () => {
    if (v.status !== "ok") throw new Error();
    expect(v.data.share.total).toBe(5);
    expect(v.data.share.entries.map((e) => [e.name, e.mentions, e.isBrand, e.prompts])).toEqual([["Halo", 3, false, 1], ["Lumen", 2, true, 2]]);
    expect(v.data.share.entries[0].share).toBeCloseTo(0.6, 6);
  });
  it("headline totals follow the doc: brand visibility over the range, runs = judged answers, citations 0 until V3", () => {
    if (v.status !== "ok") throw new Error();
    expect(v.data.totals).toMatchObject({ pct: 50, prompts: 2, runs: 4, citations: 0 });
    expect(v.data.totals.series.map((s) => s.date)).toEqual(["2026-11-09", "2026-11-10", "2026-11-11"]);
  });
});
