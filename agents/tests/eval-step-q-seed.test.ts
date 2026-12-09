// H10: the history seed read from the step-q report JSON. Files only: no model, no network, no database.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EvalResultInputSchema, computePassed, labelFor, trend } from "../src/evals/history";
import { parseStepQReport } from "../src/evals/step-q-seed";

const real = JSON.parse(readFileSync(new URL("../evals/results/step-q-report.json", import.meta.url), "utf8"));
const FP = "3f74a033fa347a2d85a65b2683da2d239b93757d2e9c9d79e8bd2a18133cd858";

describe("parseStepQReport", () => {
  it("reads the counts of the real step-q report into results with their bars", () => {
    const { results, skipped } = parseStepQReport(real);
    expect(skipped).toEqual([]);
    const by = Object.fromEntries(results.map((r) => [r.metric, { value: r.value, barMin: r.barMin, barMax: r.barMax }]));
    expect(by).toEqual({
      "report.sentencesRepassRate": { value: 1, barMin: 1, barMax: null },
      "report.sentencesJudged": { value: 204, barMin: 300, barMax: null },
      "report.sentenceUnsupportedRate": { value: 5 / 204, barMin: null, barMax: 0.05 },
      "experiments.basesUnsupportedRate": { value: 0, barMin: null, barMax: 0.05 },
      "experiments.basesJudged": { value: 71, barMin: 70, barMax: null },
      "experiments.threeExperimentsRate": { value: 22 / 30, barMin: 0.7, barMax: null },
      "report.doneRate": { value: 1, barMin: 1, barMax: null },
      "report.costPerReportUsd": { value: 0.123, barMin: null, barMax: 0.25 },
    });
    for (const r of results) {
      expect(() => EvalResultInputSchema.parse(r)).not.toThrow();
      expect(r).toMatchObject({ evalId: "step-q-report", runEnv: "live", packRef: "b2c@1", gitSha: null, promptFingerprint: FP });
      expect(r.at.toISOString()).toBe("2026-11-16T00:00:00.000Z");
      expect(r.modelIds).toEqual([
        "moonshotai.kimi-k2.5",
        "mistral.mistral-large-3-675b-instruct",
        "us.anthropic.claude-sonnet-4-6",
        "qwen",
      ]);
    }
  });

  it("records the pack the report names, and b2c v1 when it names none (C6 of ADR #179)", () => {
    expect(real.packRef).toBeUndefined();
    expect(parseStepQReport({ ...real, packRef: "b2b@1" }).results.every((r) => r.packRef === "b2b@1")).toBe(true);
    expect(() => parseStepQReport({ ...real, packRef: "b2b" })).toThrow();
  });

  it("keeps no text of the note in the results", () => {
    const out = JSON.stringify(parseStepQReport(real).results);
    for (const phrase of ["golden", "Counts only", "s3", "writer never ran", "finance"]) expect(out).not.toContain(phrase);
  });

  it("skips a metric whose phrase is missing and names it", () => {
    const { results, skipped } = parseStepQReport({ ...real, note: "writer moonshotai.kimi-k2.5, 45 of 45 reports done." });
    expect(results.map((r) => r.metric)).toEqual(["report.doneRate"]);
    expect(skipped).toContain("report.sentenceUnsupportedRate");
    expect(skipped).toHaveLength(7);
    expect(results[0]!.modelIds).toEqual(["moonshotai.kimi-k2.5"]);
  });

  it("skips a rate over zero runs", () => {
    const { skipped } = parseStepQReport({ ...real, note: "0 of 0 reports done." });
    expect(skipped).toContain("report.doneRate");
  });

  it("drops a model id that does not look like one", () => {
    const { results } = parseStepQReport({ ...real, note: "writer founder@example.com, 45 of 45 reports done." });
    expect(results[0]!.modelIds).toEqual([]);
  });

  it("takes the eval id it is given, for a copy of the report under another file name", () => {
    expect(parseStepQReport(real, { evalId: "step-q-report-2" }).results[0]!.evalId).toBe("step-q-report-2");
  });

  it.each([
    ["a fingerprint that is not 64 hex", { fingerprint: "nope" }],
    ["a date that is not a day", { date: "yesterday" }],
    ["no note", { note: undefined }],
  ])("refuses a report with %s", (_n, over) => {
    expect(() => parseStepQReport({ ...real, ...over })).toThrow();
  });

  it("gives a trend that flags only the sample below the 300 sentences asked", () => {
    const rows = parseStepQReport(real).results.map((r, i) => ({ ...r, passed: computePassed(r), ...labelFor(r.modelIds), id: i + 1 }));
    const flagged = trend(rows).filter((t) => t.latest.flags.length).map((t) => [t.metric, t.latest.flags]);
    expect(flagged).toEqual([["report.sentencesJudged", ["bar_miss"]]]);
  });
});
