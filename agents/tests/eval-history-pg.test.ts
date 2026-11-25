// H10: the Postgres eval result store and its migration, checked on SQL text with a fake pool. No database runs here.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pgEvalResultStore, type EvalResultInput } from "../src/evals/history";

const LOCK = "3f74a033fa347a2d85a65b2683da2d239b93757d2e9c9d79e8bd2a18133cd858";
const input: EvalResultInput = {
  runAt: new Date("2026-11-16T00:00:00.000Z"),
  metric: "report.sentenceUnsupportedRate",
  value: 0.0245,
  better: "lower",
  bar: 0.05,
  modelIds: { writer: "bedrock/moonshotai.kimi-k2.5" },
  promptLockHash: LOCK,
};

function fakePool(rows: unknown[] = [], rowCount = 1) {
  const calls: { text: string; params: unknown[] }[] = [];
  return { calls, pool: { query: async (text: string, params: unknown[] = []) => { calls.push({ text, params }); return { rows, rowCount }; } } };
}

describe("pgEvalResultStore", () => {
  it("appends with parameters only and skips a duplicate run of the same metric", async () => {
    const f = fakePool([{ id: "1" }], 1);
    expect(await pgEvalResultStore(f.pool).append(input)).toEqual({ created: true });
    const [c] = f.calls;
    expect(c!.text).toMatch(/INSERT INTO app\.eval_results \(run_at, metric, value, better, bar, model_ids, prompt_lock_hash\)/);
    expect(c!.text).toMatch(/ON CONFLICT \(metric, run_at\) DO NOTHING/);
    expect(c!.text).not.toContain("report.sentenceUnsupportedRate");
    expect(c!.params).toEqual([input.runAt, input.metric, 0.0245, "lower", 0.05, JSON.stringify(input.modelIds), LOCK]);
  });

  it("reports created false when the insert hit the unique key", async () => {
    const f = fakePool([], 0);
    expect(await pgEvalResultStore(f.pool).append(input)).toEqual({ created: false });
  });

  it("lists oldest run first, maps the row and caps the limit", async () => {
    const f = fakePool([{ id: "7", run_at: new Date("2026-11-16T00:00:00Z"), metric: input.metric, value: "0.0245", better: "lower", bar: null, model_ids: input.modelIds, prompt_lock_hash: LOCK }]);
    const out = await pgEvalResultStore(f.pool).list({ metric: input.metric, limit: 1e9 });
    expect(out).toEqual([{ ...input, bar: null, id: 7 }]);
    const [c] = f.calls;
    expect(c!.text).toMatch(/FROM app\.eval_results WHERE \(\$1::text IS NULL OR metric = \$1\) ORDER BY run_at, id LIMIT \$2/);
    expect(c!.params).toEqual([input.metric, 5000]);
  });

  it("lists every metric with the default limit when no option is given", async () => {
    const f = fakePool([]);
    await pgEvalResultStore(f.pool).list();
    expect(f.calls[0]!.params).toEqual([null, 1000]);
  });
});

describe("migration 0035_eval_results", () => {
  const sql = readFileSync(new URL("../migrations/0035_eval_results.sql", import.meta.url), "utf8");
  const body = /CREATE TABLE IF NOT EXISTS app\.eval_results \(([\s\S]*?)\n\);/.exec(sql)?.[1] ?? "";
  const columns = body.split("\n").map((l) => /^\s{2}([a-z_]+)\s/.exec(l)?.[1]).filter(Boolean);

  it("creates exactly the history columns: numbers, labels, model ids and the lock hash", () => {
    expect(columns).toEqual(["id", "run_at", "metric", "value", "better", "bar", "model_ids", "prompt_lock_hash", "created_at"]);
  });

  it("has no project_id, so it stays out of the per-project delete list", () => {
    expect(body).not.toMatch(/project_id/);
  });

  it("keeps free text out with checks and makes a re-import a no-op", () => {
    expect(body).toMatch(/metric\s+text\s+NOT NULL CHECK \(metric ~ /);
    expect(body).toMatch(/prompt_lock_hash\s+text\s+NOT NULL CHECK \(prompt_lock_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
    expect(body).toMatch(/jsonb_typeof\(model_ids\) = 'object'/);
    expect(body).toMatch(/UNIQUE \(metric, run_at\)/);
  });
});
