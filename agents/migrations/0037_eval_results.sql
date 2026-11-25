-- H10 eval history (ADR #158 D4): one row per metric per eval run, so a trend can flag a bar miss or a drop against the previous run.
-- Numbers, bars, model ids, the prompt-lock fingerprint and a git sha only: no prompt text, no output text, no emails, no keys.
-- No project_id: eval runs belong to no project, so this table is not in privacy/tables.ts.
-- Numbered 0037: 0035 and 0036 are kept for H1 to H3. migrate.ts applies files in name order and accepts the gap.
-- Fed by hand with `npm run eval:import` (scripts/import-evals.ts). The CI gate stays file-based and writes nothing here.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.eval_results (
  id bigserial PRIMARY KEY,
  eval_id text NOT NULL,            -- e.g. "step-q-report"
  metric text NOT NULL,             -- the key in bars.json
  value numeric NOT NULL,
  bar_min numeric NULL, bar_max numeric NULL,
  passed boolean NOT NULL,
  prompt_fingerprint text NULL,     -- from prompt-lock.json
  model_ids text[] NOT NULL DEFAULT '{}',
  git_sha text NULL,
  run_env text NOT NULL CHECK (run_env IN ('ci_fixture','live')),
  at timestamptz NOT NULL
);

-- The key the import upserts on, so a re-import updates rows instead of adding them.
CREATE UNIQUE INDEX IF NOT EXISTS eval_results_eval_metric_at_key ON app.eval_results (eval_id, metric, at);
