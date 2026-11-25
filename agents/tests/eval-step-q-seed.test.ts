// H10: the history seed read from the step-q report JSON. Files only: no model, no network, no database.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EvalResultInputSchema, trend } from "../src/evals/history";
import { parseStepQReport } from "../src/evals/step-q-seed";

const real = JSON.parse(readFileSync(new URL("../evals/results/step-q-report.json", import.meta.url), "utf8"));
const LOCK = "3f74a033fa347a2d85a65b2683da2d239b93757d2e9c9d79e8bd2a18133cd858";

describe("parseStepQReport", () => {
  it("reads the counts of the real step-q report into results with their bars", () => {
    const { results, skipped } = parseStepQReport(real);
    expect(skipped).toEqual([]);
    const by = Object.fromEntries(results.map((r) => [r.metric, { value: r.value, better: r.better, bar: r.bar }]));
    expect(by).toEqual({
      "report.sentencesRepassRate": { value: 1, better: "higher", bar: 1 },
      "report.sentencesJudged": { value: 204, better: "higher", bar: 300 },
      "report.sentenceUnsupportedRate": { value: 5 / 204, better: "lower", bar: 0.05 },
      "experiments.basesUnsupportedRate": { value: 0, better: "lower", bar: 0.05 },
      "experiments.basesJudged": { value: 71, better: "higher", bar: 70 },
      "experiments.threeExperimentsRate": { value: 22 / 30, better: "higher", bar: 0.7 },
      "report.doneRate": { value: 1, better: "higher", bar: 1 },
      "report.costPerReportUsd": { value: 0.123, better: "lower", bar: 0.25 },
    });
    for (const r of results) {
      expect(() => EvalResultInputSchema.parse(r)).not.toThrow();
      expect(r.runAt.toISOString()).toBe("2026-11-16T00:00:00.000Z");
      expect(r.promptLockHash).toBe(LOCK);
      expect(r.modelIds).toEqual({
        writer: "moonshotai.kimi-k2.5",
        verifier: "mistral.mistral-large-3-675b-instruct",
        sentenceJudge: "mistral.mistral-large-3-675b-instruct",
        readThrough: "us.anthropic.claude-sonnet-4-6",
        evalJudge: "qwen",
      });
    }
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
    expect(results[0]!.modelIds).toEqual({ writer: "moonshotai.kimi-k2.5" });
  });

  it("skips a rate over zero runs", () => {
    const { skipped } = parseStepQReport({ ...real, note: "0 of 0 reports done." });
    expect(skipped).toContain("report.doneRate");
  });

  it("drops a model id that does not look like one", () => {
    const { results } = parseStepQReport({ ...real, note: "writer founder@example.com, 45 of 45 reports done." });
    expect(results[0]!.modelIds).toEqual({});
  });

  it.each([
    ["a fingerprint that is not 64 hex", { fingerprint: "nope" }],
    ["a date that is not a day", { date: "yesterday" }],
    ["no note", { note: undefined }],
  ])("refuses a report with %s", (_n, over) => {
    expect(() => parseStepQReport({ ...real, ...over })).toThrow();
  });

  it("gives a trend that flags only the sample below the 300 sentences asked", () => {
    const rows = parseStepQReport(real).results.map((r, i) => ({ ...r, id: i + 1 }));
    const flagged = trend(rows).filter((t) => t.latest.flags.length).map((t) => [t.metric, t.latest.flags]);
    expect(flagged).toEqual([["report.sentencesJudged", ["bar_miss"]]]);
  });
});
