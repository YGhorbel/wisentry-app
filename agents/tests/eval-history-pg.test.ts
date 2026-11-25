// H10: the Postgres eval result store and migration 0037 (ADR #158 D4), checked on SQL text with a fake pool. No database runs here.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pgEvalResultStore, type EvalResult } from "../src/evals/history";

const FP = "3f74a033fa347a2d85a65b2683da2d239b93757d2e9c9d79e8bd2a18133cd858";
const AT = new Date("2026-11-16T00:00:00.000Z");
const result: Omit<EvalResult, "id"> = {
  evalId: "step-q-report",
  metric: "report.sentenceUnsupportedRate",
  value: 0.0245,
  barMin: null,
  barMax: 0.05,
  passed: true,
  promptFingerprint: FP,
  modelIds: ["moonshotai.kimi-k2.5"],
  gitSha: null,
  runEnv: "live",
  at: AT,
};

function fakePool(rows: unknown[] = [], rowCount = 1) {
  const calls: { text: string; params: unknown[] }[] = [];
  return { calls, pool: { query: async (text: string, params: unknown[] = []) => { calls.push({ text, params }); return { rows, rowCount }; } } };
}

describe("pgEvalResultStore", () => {
  it("upserts with parameters only on (eval_id, metric, at)", async () => {
    const f = fakePool([{ inserted: true }], 1);
    expect(await pgEvalResultStore(f.pool).upsert(result)).toEqual({ created: true });
    const [c] = f.calls;
    expect(c!.text).toMatch(/INSERT INTO app\.eval_results \(eval_id, metric, value, bar_min, bar_max, passed, prompt_fingerprint, model_ids, git_sha, run_env, at\)/);
    expect(c!.text).toMatch(/ON CONFLICT \(eval_id, metric, at\) DO UPDATE SET/);
    expect(c!.text).toMatch(/RETURNING \(xmax = 0\) AS inserted/);
    expect(c!.text).not.toContain("report.sentenceUnsupportedRate");
    expect(c!.params).toEqual(["step-q-report", result.metric, 0.0245, null, 0.05, true, FP, ["moonshotai.kimi-k2.5"], null, "live", AT]);
  });

  it("reports created false when the row already existed and was updated", async () => {
    const f = fakePool([{ inserted: false }], 1);
    expect(await pgEvalResultStore(f.pool).upsert(result)).toEqual({ created: false });
  });

  it("lists oldest first with optional filters, maps numeric strings, and caps the limit", async () => {
    const f = fakePool([{ id: "7", eval_id: "step-q-report", metric: result.metric, value: "0.0245", bar_min: null, bar_max: "0.05", passed: true, prompt_fingerprint: FP, model_ids: ["moonshotai.kimi-k2.5"], git_sha: null, run_env: "live", at: AT }]);
    const out = await pgEvalResultStore(f.pool).list({ evalId: "step-q-report", metric: result.metric, runEnv: "live", limit: 1e9 });
    expect(out).toEqual([{ ...result, id: 7 }]);
    const [c] = f.calls;
    expect(c!.text).toMatch(/FROM app\.eval_results WHERE \(\$1::text IS NULL OR eval_id = \$1\) AND \(\$2::text IS NULL OR metric = \$2\) AND \(\$3::text IS NULL OR run_env = \$3\) ORDER BY at, id LIMIT \$4/);
    expect(c!.params).toEqual(["step-q-report", result.metric, "live", 5000]);
  });

  it("lists every row with the default limit when no option is given, and maps a null model_ids to []", async () => {
    const f = fakePool([{ id: 1, eval_id: "e", metric: "a.b", value: 1, bar_min: "1", bar_max: null, passed: true, prompt_fingerprint: null, model_ids: null, git_sha: null, run_env: "ci_fixture", at: AT }]);
    const out = await pgEvalResultStore(f.pool).list();
    expect(f.calls[0]!.params).toEqual([null, null, null, 1000]);
    expect(out[0]).toMatchObject({ barMin: 1, modelIds: [] });
  });
});

describe("migration 0037_eval_results", () => {
  const url = new URL("../migrations/0037_eval_results.sql", import.meta.url);
  const sql = readFileSync(url, "utf8");
  const body = /CREATE TABLE IF NOT EXISTS app\.eval_results \(([\s\S]*?)\n\);/.exec(sql)?.[1] ?? "";
  const norm = (s: string) => s.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

  it("is numbered 0037, leaving 0035 and 0036 for H1 to H3", () => {
    expect(existsSync(new URL("../migrations/0035_eval_results.sql", import.meta.url))).toBe(false);
  });

  it("creates exactly the ADR #158 D4 table", () => {
    expect(norm(body)).toBe(norm(`
      id bigserial PRIMARY KEY,
      eval_id text NOT NULL,
      metric text NOT NULL,
      value numeric NOT NULL,
      bar_min numeric NULL, bar_max numeric NULL,
      passed boolean NOT NULL,
      prompt_fingerprint text NULL,
      model_ids text[] NOT NULL DEFAULT '{}',
      git_sha text NULL,
      run_env text NOT NULL CHECK (run_env IN ('ci_fixture','live')),
      at timestamptz NOT NULL`));
  });

  it("has no project_id and no column for prompt or output text", () => {
    const columns = body.split("\n").map((l) => /^\s{2}([a-z_]+)\s/.exec(l)?.[1]).filter(Boolean);
    expect(columns).toEqual(["id", "eval_id", "metric", "value", "bar_min", "passed", "prompt_fingerprint", "model_ids", "git_sha", "run_env", "at"]);
    expect(body).not.toMatch(/project_id|prompt_text|output|email|api_key|secret/i);
  });

  it("adds the unique index the idempotent import upserts on", () => {
    expect(norm(sql)).toContain("CREATE UNIQUE INDEX IF NOT EXISTS eval_results_eval_metric_at_key ON app.eval_results (eval_id, metric, at);");
  });
});
