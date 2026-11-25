import { describe, expect, it } from "vitest";
import { buildIndex, committedExamples, parseExamples, type ExampleIndex } from "../src/ask-router/examples";
import { nearestWidget } from "../src/ask-router/nearest";
import { withSpace, type EmbedFn } from "../src/ledger/embed";
import type { EmbedSpace } from "../src/ledger/space";

const SPACE: EmbedSpace = { model: "test/axes", version: "1", dims: 768 };
const OTHER: EmbedSpace = { model: "test/other", version: "1", dims: 768 };
/** A vector on the first axes: [a, b, c, ...0]. */
const v = (...xs: number[]) => [...xs, ...new Array(768 - xs.length).fill(0)];

const idx: ExampleIndex = {
  space: SPACE,
  items: [
    { widgetId: "share", vector: v(1, 0, 0) },
    { widgetId: "share", vector: v(0.9, 0.1, 0) },
    { widgetId: "sentiment", vector: v(0, 1, 0) },
    { widgetId: "none", vector: v(0, 0, 1) },
  ],
};
const OPTS = { minSim: 0.6, margin: 0.05 };

describe("ask router stage 2: nearest labelled example", () => {
  it("returns the label of the closest example when it is close and clear", () => {
    expect(nearestWidget(v(1, 0.05, 0), SPACE, idx, OPTS)).toBe("share");
    expect(nearestWidget(v(0.1, 1, 0), SPACE, idx, OPTS)).toBe("sentiment");
  });
  it("returns none when the closest examples say nothing fits", () => {
    expect(nearestWidget(v(0, 0.1, 1), SPACE, idx, OPTS)).toBe("none");
  });
  it("is null below the similarity floor", () => {
    expect(nearestWidget(v(0.3, 0.3, 0.3, 1), SPACE, idx, OPTS)).toBeNull();
  });
  it("is null when the best other label is within the margin (a tie)", () => {
    // Halfway between the closer share example and the sentiment one: both near 0.745.
    expect(nearestWidget(v(0.67, 0.75, 0), SPACE, idx, OPTS)).toBeNull();
  });
  it("is null when the ask was embedded in another space, or the vector has the wrong size", () => {
    expect(nearestWidget(v(1, 0, 0), OTHER, idx, OPTS)).toBeNull();
    expect(nearestWidget([1, 0, 0], SPACE, idx, OPTS)).toBeNull();
  });
  it("is null on an empty index or a zero vector", () => {
    expect(nearestWidget(v(1), SPACE, { space: SPACE, items: [] }, OPTS)).toBeNull();
    expect(nearestWidget(v(0), SPACE, idx, OPTS)).toBeNull();
  });
});

describe("labelled examples", () => {
  it("the committed set parses, and has examples for every route id", () => {
    const ex = committedExamples();
    const ids = new Set(ex.map((e) => e.widgetId));
    expect([...ids].sort()).toEqual(["competitor-changes", "none", "sentiment", "share", "visibility"]);
    for (const id of ids) expect(ex.filter((e) => e.widgetId === id).length).toBeGreaterThanOrEqual(8);
  });
  it("refuses an unknown widget id or an empty text", () => {
    expect(() => parseExamples([{ text: "x", widgetId: "kpis" }])).toThrow();
    expect(() => parseExamples([{ text: "", widgetId: "share" }])).toThrow();
  });
  it("buildIndex embeds as documents and keeps the embedder's space", async () => {
    const seen: string[] = [];
    const fn: EmbedFn = async (texts, purpose) => { seen.push(purpose); return texts.map((_, i) => v(i + 1)); };
    const built = await buildIndex([{ text: "a", widgetId: "share" }, { text: "b", widgetId: "none" }], withSpace(fn, SPACE));
    expect(seen).toEqual(["document"]);
    expect(built.space).toEqual(SPACE);
    expect(built.items.map((i) => i.widgetId)).toEqual(["share", "none"]);
  });
  it("buildIndex refuses vectors of the wrong size", async () => {
    const fn: EmbedFn = async (texts) => texts.map(() => [1, 0]);
    await expect(buildIndex([{ text: "a", widgetId: "share" }], withSpace(fn, SPACE))).rejects.toThrow();
  });
});
