// H10: eval history and trend on the ADR #158 D4 shape. Memory store only: no database, no model, no network.
import { describe, expect, it } from "vitest";
import { FREE_EVAL_LABEL } from "../src/evals/free-label";
import { computePassed, labelFor, memoryEvalResultStore, recordEvalResult, trend, type EvalResult, type EvalResultInput } from "../src/evals/history";

const FP = "3f74a033fa347a2d85a65b2683da2d239b93757d2e9c9d79e8bd2a18133cd858";
const input = (over: Partial<EvalResultInput> = {}): EvalResultInput => ({
  evalId: "step-q-report",
  metric: "report.sentenceUnsupportedRate",
  value: 0.0245,
  barMin: null,
  barMax: 0.05,
  promptFingerprint: FP,
  modelIds: ["moonshotai.kimi-k2.5", "mistral.mistral-large-3-675b-instruct"],
  gitSha: null,
  runEnv: "live",
  packRef: "b2c@1",
  at: new Date("2026-11-16T00:00:00.000Z"),
  ...over,
});

let nextId = 1;
const row = (day: string, value: number, over: Partial<EvalResultInput> = {}): EvalResult => {
  const i = input({ at: new Date(`${day}T00:00:00.000Z`), value, ...over });
  return { ...i, passed: computePassed(i), ...labelFor(i.modelIds), id: nextId++ };
};

describe("computePassed", () => {
  it.each([
    [0.05, null, 0.05, true],
    [0.0501, null, 0.05, false],
    [300, 300, null, true],
    [204, 300, null, false],
    [0.5, 0.4, 0.6, true],
    [0.7, 0.4, 0.6, false],
    [123, null, null, true],
  ])("value %s with bar_min %s and bar_max %s passes: %s", (value, barMin, barMax, passed) => {
    expect(computePassed({ value, barMin, barMax })).toBe(passed);
  });
});

describe("recordEvalResult", () => {
  it("stores a valid result with passed computed from its bars", async () => {
    const s = memoryEvalResultStore();
    expect(await recordEvalResult(s, input())).toEqual({ created: true });
    expect(await recordEvalResult(s, input({ metric: "report.sentencesJudged", value: 204, barMin: 300, barMax: null }))).toEqual({ created: true });
    const all = await s.list();
    expect(all.map((r) => [r.metric, r.passed])).toEqual([["report.sentenceUnsupportedRate", true], ["report.sentencesJudged", false]]);
    expect(all[0]).toMatchObject({ evalId: "step-q-report", value: 0.0245, barMax: 0.05, promptFingerprint: FP, runEnv: "live", gitSha: null });
    expect(typeof all[0]!.id).toBe("number");
  });

  it("upserts on (eval_id, metric, at): the same key replaces the row and adds none", async () => {
    const s = memoryEvalResultStore();
    expect((await recordEvalResult(s, input())).created).toBe(true);
    expect((await recordEvalResult(s, input({ value: 0.06 }))).created).toBe(false);
    const all = await s.list();
    expect(all.map((x) => [x.value, x.passed])).toEqual([[0.06, false]]);
    expect((await recordEvalResult(s, input({ evalId: "other-eval" }))).created).toBe(true);
    expect((await recordEvalResult(s, input({ at: new Date("2026-11-17T00:00:00Z") }))).created).toBe(true);
    expect(await s.list()).toHaveLength(3);
  });

  it("keys on the pack too (C6 of ADR #179): the same eval, metric and time under another pack is a new row", async () => {
    const s = memoryEvalResultStore();
    expect((await recordEvalResult(s, input())).created).toBe(true);
    expect((await recordEvalResult(s, input({ packRef: "b2b@1", value: 0.01 }))).created).toBe(true);
    expect((await recordEvalResult(s, input({ packRef: "b2b@1", value: 0.02 }))).created).toBe(false);
    expect((await s.list()).map((r) => [r.packRef, r.value])).toEqual([["b2c@1", 0.0245], ["b2b@1", 0.02]]);
  });

  it("keeps model ids unique and in order", async () => {
    const s = memoryEvalResultStore();
    await recordEvalResult(s, input({ modelIds: ["a.b", "c.d", "a.b"] }));
    expect((await s.list())[0]!.modelIds).toEqual(["a.b", "c.d"]);
  });

  it.each([
    ["an eval id with spaces", { evalId: "step q" }],
    ["an eval id that is a sentence", { evalId: "the writer said the market is large" }],
    ["a metric that is a sentence", { metric: "the market is large" }],
    ["a metric with no area", { metric: "unsupported" }],
    ["a value that is not finite", { value: Number.NaN }],
    ["an infinite bar", { barMax: Number.POSITIVE_INFINITY }],
    ["bar_min above bar_max", { barMin: 0.9, barMax: 0.1 }],
    ["a model id with an email", { modelIds: ["founder@example.com"] }],
    ["a model id with spaces", { modelIds: ["kimi k2"] }],
    ["more than 8 model ids", { modelIds: Array.from({ length: 9 }, (_, i) => `m.${i}`) }],
    ["a fingerprint that is not 64 hex", { promptFingerprint: "abc" }],
    ["a git sha that is not hex", { gitSha: "main" }],
    ["an unknown run env", { runEnv: "staging" as never }],
    ["an invalid date", { at: new Date("nope") }],
    ["no pack ref", { packRef: undefined as never }],
    ["a pack ref with no version", { packRef: "b2c" }],
    ["a pack ref with version 0", { packRef: "b2b@0" }],
    ["a pack ref for an unknown class", { packRef: "enterprise@1" }],
    ["a pack ref with trailing text", { packRef: "b2c@1 founder@example.com" }],
    ["an extra key such as prompt text", { prompt: "You are a market analyst" } as Partial<EvalResultInput>],
  ])("refuses %s", async (_n, over) => {
    const s = memoryEvalResultStore();
    await expect(recordEvalResult(s, input(over))).rejects.toThrow();
    expect(await s.list()).toEqual([]);
  });

  it("accepts a null fingerprint, a short git sha and a ci_fixture run", async () => {
    const s = memoryEvalResultStore();
    await recordEvalResult(s, input({ promptFingerprint: null, gitSha: "96292d3", runEnv: "ci_fixture", modelIds: [] }));
    expect((await s.list())[0]).toMatchObject({ promptFingerprint: null, gitSha: "96292d3", runEnv: "ci_fixture", modelIds: [] });
  });
});

describe("memoryEvalResultStore.list", () => {
  it("filters by eval id, metric and run env, orders by time, and caps the limit", async () => {
    const s = memoryEvalResultStore();
    await recordEvalResult(s, input({ at: new Date("2026-11-18T00:00:00Z") }));
    await recordEvalResult(s, input({ at: new Date("2026-11-16T00:00:00Z") }));
    await recordEvalResult(s, input({ metric: "report.doneRate", value: 1, barMin: 1, barMax: null }));
    await recordEvalResult(s, input({ runEnv: "ci_fixture", at: new Date("2026-11-17T00:00:00Z") }));
    expect((await s.list({ metric: "report.sentenceUnsupportedRate", runEnv: "live" })).map((r) => r.at.toISOString().slice(0, 10))).toEqual(["2026-11-16", "2026-11-18"]);
    expect(await s.list({ evalId: "nothing" })).toEqual([]);
    expect(await s.list({ limit: 2 })).toHaveLength(2);
    expect(await s.list({ limit: 0 })).toHaveLength(1);
  });

  it("returns copies, so a caller cannot change the stored rows", async () => {
    const s = memoryEvalResultStore();
    await recordEvalResult(s, input());
    const [a] = await s.list();
    a!.modelIds.push("x.y");
    a!.at.setUTCFullYear(2000);
    const [b] = await s.list();
    expect(b!.modelIds).toHaveLength(2);
    expect(b!.at.getUTCFullYear()).toBe(2026);
  });
});

describe("trend", () => {
  it("is empty for no results", () => {
    expect(trend([])).toEqual([]);
  });

  it("flags a bar miss from passed and a drop on a lower-is-better metric (bar_max only)", () => {
    const t = trend([row("2026-11-16", 0.0245), row("2026-11-18", 0.06), row("2026-11-17", 0.03)]);
    expect(t).toHaveLength(1);
    expect(t[0]!.direction).toBe("lower");
    expect(t[0]!.points.map((p) => [p.value, p.previous, p.flags])).toEqual([
      [0.0245, null, []],
      [0.03, 0.0245, ["drop"]],
      [0.06, 0.03, ["bar_miss", "drop"]],
    ]);
    expect(t[0]!.latest.delta).toBeCloseTo(0.03);
  });

  it("treats bar_min only as higher is better", () => {
    const t = trend([row("2026-11-16", 300, { metric: "report.sentencesJudged", barMin: 300, barMax: null }), row("2026-11-17", 204, { metric: "report.sentencesJudged", barMin: 300, barMax: null })]);
    expect(t[0]!.direction).toBe("higher");
    expect(t[0]!.latest.flags).toEqual(["bar_miss", "drop"]);
  });

  it("does not flag a drop when the direction is unknown (no bar, or both bars)", () => {
    const none = trend([row("2026-11-16", 1, { barMax: null }), row("2026-11-17", 5, { barMax: null })]);
    expect(none[0]!.direction).toBeNull();
    expect(none[0]!.latest.flags).toEqual([]);
    const both = trend([row("2026-11-16", 0.5, { barMin: 0.4, barMax: 0.6 }), row("2026-11-17", 0.7, { barMin: 0.4, barMax: 0.6 })]);
    expect(both[0]!.direction).toBeNull();
    expect(both[0]!.latest.flags).toEqual(["bar_miss"]);
  });

  it("ignores a change within the tolerance and an improvement", () => {
    const t = trend([row("2026-11-16", 0.03), row("2026-11-17", 0.031), row("2026-11-18", 0.01)], { tolerance: 0.005 });
    expect(t[0]!.points.map((p) => p.flags)).toEqual([[], [], []]);
  });

  it("never compares two packs (C6 of ADR #179), and carries the pack ref on each series", () => {
    const t = trend([row("2026-11-16", 0.01), row("2026-11-17", 0.04, { packRef: "b2b@1" }), row("2026-11-18", 0.02, { packRef: "b2c@2" })]);
    expect(t.map((x) => [x.packRef, x.points.length, x.latest.flags])).toEqual([
      ["b2b@1", 1, []],
      ["b2c@1", 1, []],
      ["b2c@2", 1, []],
    ]);
  });

  it("never compares a ci_fixture run with a live run, nor two evals", () => {
    const t = trend([row("2026-11-16", 0.01), row("2026-11-17", 0.04, { runEnv: "ci_fixture" }), row("2026-11-18", 0.03, { evalId: "other-eval" })]);
    expect(t.map((x) => [x.evalId, x.runEnv, x.points.length, x.latest.flags])).toEqual([
      ["other-eval", "live", 1, []],
      ["step-q-report", "ci_fixture", 1, []],
      ["step-q-report", "live", 1, []],
    ]);
  });

  it("carries the fingerprint and model ids of each point, and sorts series by eval, metric and run env", () => {
    const t = trend([row("2026-11-16", 1, { metric: "report.doneRate", barMin: 1, barMax: null }), row("2026-11-16", 0.01)]);
    expect(t.map((x) => x.metric)).toEqual(["report.doneRate", "report.sentenceUnsupportedRate"]);
    expect(t[0]!.latest).toMatchObject({ promptFingerprint: FP, modelIds: ["moonshotai.kimi-k2.5", "mistral.mistral-large-3-675b-instruct"], passed: true });
  });
});

describe("free-model label (#205)", () => {
  const GROQ = "groq/openai/gpt-oss-20b";

  it("records the models and whether one is free, with the label on a free result", async () => {
    const s = memoryEvalResultStore();
    await recordEvalResult(s, input({ modelIds: [GROQ, "moonshotai.kimi-k2.5"] }));
    await recordEvalResult(s, input({ metric: "report.doneRate" }));
    const [a, b] = await s.list();
    expect(a).toMatchObject({ metric: "report.sentenceUnsupportedRate", modelIds: [GROQ, "moonshotai.kimi-k2.5"], freeModel: true, label: FREE_EVAL_LABEL });
    expect(b).toMatchObject({ metric: "report.doneRate", freeModel: false, label: null });
  });

  it("the store refuses a free row without the exact label, and a Bedrock row with it", async () => {
    const s = memoryEvalResultStore();
    const i = input({ modelIds: [GROQ] });
    await expect(s.upsert({ ...i, passed: true, freeModel: true, label: null } as never)).rejects.toThrow(/label/);
    await expect(s.upsert({ ...i, passed: true, freeModel: true, label: "free" } as never)).rejects.toThrow(/label/);
    await expect(s.upsert({ ...input(), passed: true, freeModel: false, label: FREE_EVAL_LABEL } as never)).rejects.toThrow(/label/);
    await expect(s.upsert({ ...i, passed: true, freeModel: false, label: null })).rejects.toThrow(/label/);
    expect(await s.list()).toEqual([]);
  });

  it("trend never puts a free run in a Bedrock series, and every free series and point carries the label", () => {
    const t = trend([row("2026-11-16", 0.01), row("2026-11-17", 0.2, { modelIds: [GROQ] })]);
    expect(t).toHaveLength(2);
    const free = t.find((x) => x.freeModel)!;
    const paid = t.find((x) => !x.freeModel)!;
    expect(free.label).toBe(FREE_EVAL_LABEL);
    expect(free.points.every((p) => p.label === FREE_EVAL_LABEL)).toBe(true);
    expect(free.latest.flags).not.toContain("drop");
    expect(paid.label).toBeNull();
    expect(paid.points.every((p) => p.label === null)).toBe(true);
  });

  it("trend refuses a free row that lost its label", () => {
    const bad = { ...row("2026-11-16", 0.01, { modelIds: [GROQ] }), label: null } as never;
    expect(() => trend([bad])).toThrow(/label/);
  });
});
