// H10: importing agents/evals/results/*.json into the eval history, and the import-evals CLI. Memory store only: no database, no network.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { main } from "../scripts/import-evals";
import { memoryEvalResultStore, type EvalResultStore } from "../src/evals/history";
import { importEvalResults, readResultFiles } from "../src/evals/import";

const RESULTS = fileURLToPath(new URL("../evals/results", import.meta.url));

function dirWith(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), "h10-results-"));
  for (const [n, t] of Object.entries(files)) writeFileSync(join(d, n), t);
  return d;
}

describe("importEvalResults", () => {
  it("imports the real results dir once, and a second import only updates", async () => {
    const store = memoryEvalResultStore();
    const files = await readResultFiles(RESULTS);
    expect(files.map((f) => f.name)).toEqual(["step-q-report.json"]);
    expect(await importEvalResults(store, files)).toEqual({ files: 1, created: 8, updated: 0, skippedFiles: [], skippedMetrics: [] });
    expect(await importEvalResults(store, files)).toEqual({ files: 1, created: 0, updated: 8, skippedFiles: [], skippedMetrics: [] });
    const rows = await store.list();
    expect(rows).toHaveLength(8);
    expect(rows.filter((r) => !r.passed).map((r) => r.metric)).toEqual(["report.sentencesJudged"]);
  });

  it("skips a file with no known parser, a bad name or bad JSON, and names the reason", async () => {
    const store = memoryEvalResultStore();
    const files = [
      { name: "brief-replay.json", text: "{}" },
      { name: "step q report.json", text: "{}" },
      { name: "step-q-report.json", text: "{not json" },
    ];
    const r = await importEvalResults(store, files);
    expect(r.skippedFiles).toEqual([
      { name: "brief-replay.json", reason: "no parser" },
      { name: "step q report.json", reason: "bad name" },
      { name: "step-q-report.json", reason: "invalid" },
    ]);
    expect(r.created).toBe(0);
    expect(await store.list()).toEqual([]);
  });

  it("reads only .json files, sorted", async () => {
    const d = dirWith({ "b.json": "{}", "a.json": "{}", "notes.md": "x" });
    expect((await readResultFiles(d)).map((f) => f.name)).toEqual(["a.json", "b.json"]);
  });
});

function run(argv: string[], env: Record<string, string | undefined>, store: EvalResultStore, resultsDir = RESULTS) {
  const out: string[] = [], err: string[] = [], opened: string[] = [];
  let closed = 0;
  const code = main(argv, env, {
    openStore: (url) => { opened.push(url); return { store, close: async () => { closed++; } }; },
    resultsDir,
    out: (s) => out.push(s),
    err: (s) => err.push(s),
  });
  return { code, out, err, opened, closed: () => closed };
}

describe("import-evals main", () => {
  it("needs DATABASE_URL and opens nothing without it", async () => {
    const r = run([], {}, memoryEvalResultStore());
    expect(await r.code).toBe(2);
    expect(r.err[0]).toMatch(/DATABASE_URL/);
    expect(r.opened).toEqual([]);
  });

  it("exits 2 on any argument", async () => {
    const r = run(["--nope"], { DATABASE_URL: "postgresql://x" }, memoryEvalResultStore());
    expect(await r.code).toBe(2);
    expect(r.err[0]).toMatch(/^usage: eval:import/);
  });

  it("upserts the results dir, prints counts only, and closes the store", async () => {
    const store = memoryEvalResultStore();
    const r = run([], { DATABASE_URL: "postgresql://x" }, store);
    expect(await r.code).toBe(0);
    expect(r.opened).toEqual(["postgresql://x"]);
    expect(r.closed()).toBe(1);
    expect(r.out).toEqual(["import-evals: 1 files, 8 new, 0 updated, 0 metrics skipped"]);
    const again = run([], { DATABASE_URL: "postgresql://x" }, store);
    expect(await again.code).toBe(0);
    expect(again.out).toEqual(["import-evals: 1 files, 0 new, 8 updated, 0 metrics skipped"]);
    expect(await store.list()).toHaveLength(8);
  });

  it("prints a skipped file by a safe name and its reason, never its content", async () => {
    const d = dirWith({ "other-eval.json": JSON.stringify({ note: "founder@example.com said the market is large" }) });
    const r = run([], { DATABASE_URL: "postgresql://x" }, memoryEvalResultStore(), d);
    expect(await r.code).toBe(0);
    expect(r.out).toContain("import-evals: skipped other-eval.json (no parser)");
    expect(r.out.join("\n")).not.toMatch(/founder|market/);
  });

  it("exits 1 on a store failure, with a fixed message, and still closes the store", async () => {
    const broken: EvalResultStore = { upsert: async () => { throw new Error("connection refused for founder@example.com"); }, list: async () => [] };
    const r = run([], { DATABASE_URL: "postgresql://x" }, broken);
    expect(await r.code).toBe(1);
    expect(r.err).toEqual(["import-evals: failed (could not read the results or write the store)"]);
    expect(r.closed()).toBe(1);
  });
});
