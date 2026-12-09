// H10: the eval-trend CLI with injected deps. It only prints. Memory store only: no database, no model, no network.
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { formatTrend, main } from "../scripts/eval-trend";
import { memoryEvalResultStore, recordEvalResult, type EvalResultStore } from "../src/evals/history";
import { importEvalResults, readResultFiles } from "../src/evals/import";

const RESULTS = fileURLToPath(new URL("../evals/results", import.meta.url));
const FP = "3f74a033fa347a2d85a65b2683da2d239b93757d2e9c9d79e8bd2a18133cd858";

function run(argv: string[], env: Record<string, string | undefined> = {}, store: EvalResultStore = memoryEvalResultStore()) {
  const out: string[] = [], err: string[] = [], opened: string[] = [];
  let closed = 0;
  const code = main(argv, env, {
    openStore: (url) => { opened.push(url); return { store, close: async () => { closed++; } }; },
    resultsDir: RESULTS,
    out: (s) => out.push(s),
    err: (s) => err.push(s),
  });
  return { code, out, err, opened, closed: () => closed };
}

async function seeded(): Promise<EvalResultStore> {
  const store = memoryEvalResultStore();
  await importEvalResults(store, await readResultFiles(RESULTS));
  return store;
}

describe("eval-trend main", () => {
  it("without DATABASE_URL reads the results dir into memory, saves nothing, and prints one line per series", async () => {
    const r = run([]);
    expect(await r.code).toBe(0);
    expect(r.opened).toEqual([]);
    expect(r.out[0]).toBe("eval-trend: no DATABASE_URL: reading evals/results into memory, nothing is saved");
    const lines = r.out.filter((l) => l.startsWith("  "));
    expect(lines).toHaveLength(8);
    expect(lines.find((l) => l.includes("report.sentencesJudged"))).toMatch(/^  2026-11-16  step-q-report  live  b2c@1  report\.sentencesJudged  204  bar >= 300 .*bar_miss/);
    expect(lines.find((l) => l.includes("report.sentenceUnsupportedRate"))).toMatch(/0\.0245  bar <= 0\.05 .* ok  fp 3f74a033fa34  runs 1$/);
    expect(r.out.at(-1)).toBe("eval-trend: 8 series, 1 flagged");
  });

  it("with DATABASE_URL reads the store only, and closes it", async () => {
    const r = run([], { DATABASE_URL: "postgresql://x" }, await seeded());
    expect(await r.code).toBe(0);
    expect(r.opened).toEqual(["postgresql://x"]);
    expect(r.closed()).toBe(1);
    expect(r.out.filter((l) => l.startsWith("  "))).toHaveLength(8);
    expect(r.out.join("\n")).not.toMatch(/nothing is saved/);
  });

  it("flags a drop against the previous run of the same series and shows the delta", async () => {
    const store = await seeded();
    await recordEvalResult(store, { evalId: "step-q-report", metric: "report.sentenceUnsupportedRate", value: 0.04, barMin: null, barMax: 0.05, promptFingerprint: FP, modelIds: [], gitSha: null, runEnv: "live", packRef: "b2c@1", at: new Date("2026-11-20T00:00:00Z") });
    const r = run(["--metric", "report.sentenceUnsupportedRate", "--eval", "step-q-report", "--env", "live"], { DATABASE_URL: "postgresql://x" }, store);
    expect(await r.code).toBe(0);
    const lines = r.out.filter((l) => l.startsWith("  "));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/2026-11-20 .*0\.04 .*prev 0\.0245 .*delta \+0\.0155 .*drop/);
  });

  it("shows bar none and fp - for a series with no bar and no fingerprint", async () => {
    const store = memoryEvalResultStore();
    await recordEvalResult(store, { evalId: "gate", metric: "evals.mockVerdictPassed", value: 3, barMin: null, barMax: null, promptFingerprint: null, modelIds: [], gitSha: null, runEnv: "ci_fixture", packRef: "b2c@1", at: new Date("2026-11-18T00:00:00Z") });
    const r = run([], { DATABASE_URL: "postgresql://x" }, store);
    expect(await r.code).toBe(0);
    expect(r.out.find((l) => l.startsWith("  "))).toMatch(/ci_fixture  b2c@1  evals\.mockVerdictPassed  3  bar none .* ok  fp -  runs 1$/);
  });

  it("prints the free-model label on a free series, apart from the Bedrock series (#205)", async () => {
    const store = memoryEvalResultStore();
    const base = { evalId: "gate", metric: "evals.mockVerdictPassed", value: 3, barMin: null, barMax: null, promptFingerprint: null, gitSha: null, runEnv: "live", packRef: "b2c@1", at: new Date("2026-11-18T00:00:00Z") } as const;
    await recordEvalResult(store, { ...base, modelIds: ["bedrock/amazon.nova-lite-v1:0"] });
    await recordEvalResult(store, { ...base, packRef: "b2b@1", modelIds: ["groq/openai/gpt-oss-20b"] });
    const r = run([], { DATABASE_URL: "postgresql://x" }, store);
    expect(await r.code).toBe(0);
    const lines = r.out.filter((l) => l.startsWith("  "));
    expect(lines).toHaveLength(2);
    expect(lines.filter((l) => l.includes("[free model, not comparable to Bedrock]"))).toEqual([expect.stringContaining("b2b@1")]);
  });

  it("formatTrend refuses a free series that lost its label (#205)", () => {
    const p = { at: new Date("2026-11-18T00:00:00Z"), value: 1, barMin: null, barMax: null, passed: true, previous: null, delta: null, flags: [], modelIds: ["groq/openai/gpt-oss-20b"], promptFingerprint: null, label: null };
    const t = { evalId: "gate", metric: "a.b", runEnv: "live", packRef: "b2c@1", freeModel: true, label: null, direction: null, points: [p], latest: p } as const;
    expect(() => formatTrend(t as never)).toThrow(/label/);
  });

  it("says so when there is nothing to show", async () => {
    const r = run(["--eval", "nothing"]);
    expect(await r.code).toBe(0);
    expect(r.out.at(-1)).toBe("eval-trend: no results");
  });

  it("prints no text from the report note", async () => {
    const r = run([]);
    await r.code;
    const all = r.out.join("\n");
    for (const phrase of ["golden", "Counts only", "s3", "finance", "writer never ran"]) expect(all).not.toContain(phrase);
  });

  it.each([
    ["an unknown option", ["--nope"]],
    ["the old seed option", ["--seed", "x.json"]],
    ["a metric that is not a metric name", ["--metric", "hello world"]],
    ["an eval id that is not one", ["--eval", "step q"]],
    ["an unknown run env", ["--env", "staging"]],
    ["a negative tolerance", ["--tolerance", "-1"]],
    ["a tolerance that is not a number", ["--tolerance", "abc"]],
  ])("exits 2 on %s", async (_n, argv) => {
    const r = run(argv);
    expect(await r.code).toBe(2);
    expect(r.err[0]).toMatch(/^usage: eval:trend/);
  });

  it("exits 1 on a store failure, with a fixed message, and still closes the store", async () => {
    const broken: EvalResultStore = { upsert: async () => ({ created: false }), list: async () => { throw new Error("password authentication failed"); } };
    const r = run([], { DATABASE_URL: "postgresql://x" }, broken);
    expect(await r.code).toBe(1);
    expect(r.err).toEqual(["eval-trend: failed (could not read the results or the store)"]);
    expect(r.closed()).toBe(1);
  });
});
