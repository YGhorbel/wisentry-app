// H10: the Postgres eval result store and migration 0037 (ADR #158 D4), checked on SQL text with a fake pool. No database runs here.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FREE_EVAL_LABEL } from "../src/evals/free-label";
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
  packRef: "b2c@1",
  at: AT,
  freeModel: false,
  label: null,
};

function fakePool(rows: unknown[] = [], rowCount = 1) {
  const calls: { text: string; params: unknown[] }[] = [];
  return { calls, pool: { query: async (text: string, params: unknown[] = []) => { calls.push({ text, params }); return { rows, rowCount }; } } };
}

describe("pgEvalResultStore", () => {
  it("upserts with parameters only on (eval_id, metric, pack_ref, at)", async () => {
    const f = fakePool([{ inserted: true }], 1);
    expect(await pgEvalResultStore(f.pool).upsert(result)).toEqual({ created: true });
    const [c] = f.calls;
    expect(c!.text).toMatch(/INSERT INTO app\.eval_results \(eval_id, metric, value, bar_min, bar_max, passed, prompt_fingerprint, model_ids, git_sha, run_env, pack_ref, at, free_model, label\)/);
    expect(c!.text).toMatch(/VALUES \(\$1,\$2,\$3,\$4,\$5,\$6,\$7,\$8::text\[\],\$9,\$10,\$11,\$12,\$13,\$14\)/);
    expect(c!.text).toMatch(/ON CONFLICT \(eval_id, metric, pack_ref, at\) DO UPDATE SET/);
    expect(c!.text).toMatch(/RETURNING \(xmax = 0\) AS inserted/);
    expect(c!.text).not.toContain("report.sentenceUnsupportedRate");
    expect(c!.params).toEqual(["step-q-report", result.metric, 0.0245, null, 0.05, true, FP, ["moonshotai.kimi-k2.5"], null, "live", "b2c@1", AT, false, null]);
  });

  it("reports created false when the row already existed and was updated", async () => {
    const f = fakePool([{ inserted: false }], 1);
    expect(await pgEvalResultStore(f.pool).upsert(result)).toEqual({ created: false });
  });

  it("lists oldest first with optional filters, maps numeric strings, and caps the limit", async () => {
    const f = fakePool([{ id: "7", eval_id: "step-q-report", metric: result.metric, value: "0.0245", bar_min: null, bar_max: "0.05", passed: true, prompt_fingerprint: FP, model_ids: ["moonshotai.kimi-k2.5"], git_sha: null, run_env: "live", pack_ref: "b2c@1", at: AT, free_model: false, label: null }]);
    const out = await pgEvalResultStore(f.pool).list({ evalId: "step-q-report", metric: result.metric, runEnv: "live", limit: 1e9 });
    expect(out).toEqual([{ ...result, id: 7 }]);
    const [c] = f.calls;
    expect(c!.text).toMatch(/FROM app\.eval_results WHERE \(\$1::text IS NULL OR eval_id = \$1\) AND \(\$2::text IS NULL OR metric = \$2\) AND \(\$3::text IS NULL OR run_env = \$3\) ORDER BY at, id LIMIT \$4/);
    expect(c!.params).toEqual(["step-q-report", result.metric, "live", 5000]);
  });

  it("lists every row with the default limit when no option is given, and maps a null model_ids to []", async () => {
    const f = fakePool([{ id: 1, eval_id: "e", metric: "a.b", value: 1, bar_min: "1", bar_max: null, passed: true, prompt_fingerprint: null, model_ids: null, git_sha: null, run_env: "ci_fixture", pack_ref: "b2b@1", at: AT, free_model: null, label: null }]);
    const out = await pgEvalResultStore(f.pool).list();
    expect(f.calls[0]!.params).toEqual([null, null, null, 1000]);
    expect(out[0]).toMatchObject({ barMin: 1, modelIds: [], packRef: "b2b@1" });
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

describe("migration 0043_eval_pack_ref (C6 of ADR #179)", () => {
  const sql = readFileSync(new URL("../migrations/0043_eval_pack_ref.sql", import.meta.url), "utf8");
  const code = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

  it("adds pack_ref with the same check as app.runs.pack_ref in 0041", () => {
    const runs = readFileSync(new URL("../migrations/0041_project_class.sql", import.meta.url), "utf8");
    const check = "CHECK (pack_ref ~ '^(b2c|b2b|b2b2c)@[1-9][0-9]{0,5}$')";
    expect(runs).toContain(check);
    expect(code).toContain(`ALTER TABLE app.eval_results ADD COLUMN IF NOT EXISTS pack_ref text NULL ${check};`);
  });

  it("backfills old rows silently to b2c v1, then makes the column required", () => {
    const fill = code.indexOf("UPDATE app.eval_results SET pack_ref = 'b2c@1' WHERE pack_ref IS NULL;");
    const req = code.indexOf("ALTER TABLE app.eval_results ALTER COLUMN pack_ref SET NOT NULL;");
    expect(fill).toBeGreaterThan(0);
    expect(req).toBeGreaterThan(fill);
    expect(code).not.toMatch(/INSERT INTO|project_class_events|RAISE/);
  });

  it("moves the upsert key to (eval_id, metric, pack_ref, at)", () => {
    const add = code.indexOf("CREATE UNIQUE INDEX IF NOT EXISTS eval_results_eval_metric_pack_at_key ON app.eval_results (eval_id, metric, pack_ref, at);");
    const drop = code.indexOf("DROP INDEX IF EXISTS app.eval_results_eval_metric_at_key;");
    expect(add).toBeGreaterThan(0);
    expect(drop).toBeGreaterThan(add);
  });

  it("is idempotent: every statement can run twice", () => {
    for (const stmt of code.split(";").map((x) => x.trim()).filter(Boolean)) {
      expect(stmt).toMatch(/IF NOT EXISTS|IF EXISTS|WHERE pack_ref IS NULL|SET NOT NULL/);
    }
  });
});

describe("free-model label in Postgres (#205)", () => {
  const free: Omit<EvalResult, "id"> = { ...result, modelIds: ["groq/openai/gpt-oss-20b"], freeModel: true, label: FREE_EVAL_LABEL };

  it("writes free_model and the label, and updates them on conflict", async () => {
    const f = fakePool([{ inserted: true }], 1);
    await pgEvalResultStore(f.pool).upsert(free);
    const [c] = f.calls;
    expect(c!.params.slice(-2)).toEqual([true, FREE_EVAL_LABEL]);
    expect(c!.text).toMatch(/free_model = EXCLUDED\.free_model, label = EXCLUDED\.label/);
  });

  it("refuses to write a free row without the label", async () => {
    const f = fakePool([{ inserted: true }], 1);
    await expect(pgEvalResultStore(f.pool).upsert({ ...free, label: null } as never)).rejects.toThrow(/label/);
    expect(f.calls).toEqual([]);
  });

  it("reads free_model and the label back", async () => {
    const f = fakePool([{ id: 3, eval_id: "e", metric: "a.b", value: 1, bar_min: null, bar_max: null, passed: true, prompt_fingerprint: null, model_ids: ["groq/openai/gpt-oss-20b"], git_sha: null, run_env: "live", pack_ref: "b2c@1", at: AT, free_model: true, label: FREE_EVAL_LABEL }]);
    expect((await pgEvalResultStore(f.pool).list())[0]).toMatchObject({ freeModel: true, label: FREE_EVAL_LABEL });
  });

  it("refuses to read a free row whose label is missing", async () => {
    const f = fakePool([{ id: 3, eval_id: "e", metric: "a.b", value: 1, bar_min: null, bar_max: null, passed: true, prompt_fingerprint: null, model_ids: [], git_sha: null, run_env: "live", pack_ref: "b2c@1", at: AT, free_model: true, label: null }]);
    await expect(pgEvalResultStore(f.pool).list()).rejects.toThrow(/label/);
  });
});

describe("migration 0046_eval_free_label (#205)", () => {
  const sql = readFileSync(new URL("../migrations/0046_eval_free_label.sql", import.meta.url), "utf8");
  const code = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

  it("adds free_model and label idempotently, old rows Bedrock (false, no label)", () => {
    expect(code).toContain("ALTER TABLE app.eval_results ADD COLUMN IF NOT EXISTS free_model boolean NOT NULL DEFAULT false;");
    expect(code).toContain("ALTER TABLE app.eval_results ADD COLUMN IF NOT EXISTS label text NULL;");
  });

  it("checks in the database that a free row carries the exact label and a Bedrock row none", () => {
    expect(code).toContain(`CHECK ((free_model AND label = '${FREE_EVAL_LABEL}') OR (NOT free_model AND label IS NULL))`);
    expect(code).toMatch(/DROP CONSTRAINT IF EXISTS eval_results_free_label_check/);
  });

  it("adds no project_id and no text column for prompts or outputs", () => {
    expect(code).not.toMatch(/project_id|prompt_text|output|email/i);
  });
});
