import { describe, expect, it } from "vitest";
import { effectiveLabels, parseRealSet } from "../src/visibility/eval/set";

const row = (extra: Record<string, unknown> = {}) => JSON.stringify({
  id: "ans_1", lang: "en", brand: { name: "Habitica", aliases: [], domains: ["habitica.com"] }, competitors: [{ name: "Todoist", aliases: [], domains: [] }],
  text: "Habitica turns habits into a game. Todoist is a task manager.", yourLabels: {}, ...extra,
});

describe("parseRealSet (rows exported by vis-live-run)", () => {
  it("refuses an unlabelled row, so the judge is never scored against nothing", () => {
    expect(() => parseRealSet(row())).toThrow(/yourLabels is empty/);
  });
  it("turns the founder's labels into block 'real' rows and uses only those labels", () => {
    const rows = parseRealSet(row({ yourLabels: { Habitica: { verdict: "positive" }, Todoist: { verdict: "neutral" } } }));
    expect(rows).toHaveLength(1);
    expect(rows[0].block).toBe("real");
    expect(Object.fromEntries(Object.entries(effectiveLabels(rows[0])).map(([k, v]) => [k, v.verdict]))).toEqual({ Habitica: "positive", Todoist: "neutral" });
  });
  it("refuses labels that miss a tracked entity or name an unknown one", () => {
    expect(() => parseRealSet(row({ yourLabels: { Habitica: { verdict: "positive" } } }))).toThrow(/cover exactly the tracked entities/);
    expect(() => parseRealSet(row({ yourLabels: { Habitica: { verdict: "positive" }, Todoist: { verdict: "neutral" }, Other: { verdict: "neutral" } } }))).toThrow();
  });
  it("refuses an invalid verdict", () => {
    expect(() => parseRealSet(row({ yourLabels: { Habitica: { verdict: "great" }, Todoist: { verdict: "neutral" } } }))).toThrow();
  });
  it("ignores assistant labels if a file carries them: only yourLabels count", () => {
    const rows = parseRealSet(row({ labels: { Habitica: { verdict: "negative" }, Todoist: { verdict: "negative" } }, yourLabels: { Habitica: { verdict: "positive" }, Todoist: { verdict: "neutral" } } }));
    expect(effectiveLabels(rows[0]).Habitica.verdict).toBe("positive");
  });
});
