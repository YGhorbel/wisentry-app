-- H10 eval history: one row per metric per eval run, so a trend can flag a bar miss or a drop against the previous run.
-- Numbers, fixed labels, model ids and the prompt-lock hash only: no prompt text, no output text, no emails, no keys.
-- No project_id: eval runs belong to no project, so this table is not in privacy/tables.ts.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.eval_results (
  id               bigserial        PRIMARY KEY,
  run_at           timestamptz      NOT NULL,
  metric           text             NOT NULL CHECK (metric ~ '^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$' AND length(metric) <= 80),
  value            double precision NOT NULL CHECK (value NOT IN ('NaN'::float8, 'Infinity'::float8, '-Infinity'::float8)),
  better           text             NOT NULL CHECK (better IN ('higher','lower')),
  bar              double precision CHECK (bar IS NULL OR bar NOT IN ('NaN'::float8, 'Infinity'::float8, '-Infinity'::float8)),
  model_ids        jsonb            NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(model_ids) = 'object' AND length(model_ids::text) <= 1200),
  prompt_lock_hash text             NOT NULL CHECK (prompt_lock_hash ~ '^[0-9a-f]{64}$'),
  created_at       timestamptz      NOT NULL DEFAULT now(),
  UNIQUE (metric, run_at)
);
