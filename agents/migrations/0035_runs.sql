-- H1 (ADR #158 D1): one generic run record per Mastra workflow run, its steps, and the spend joined by the run. Ids, enums, numbers and times only:
-- no column holds page text, model output, emails or idea text (the 0012 privacy rule; tests/harness-schema.test.ts checks the information schema).
-- Idempotent; applied by `npm run db:migrate` (scripts/migrate.ts), never drizzle-kit.
-- Retention: run_steps rows are kept 30 days (founder decision, 2026-11-18), the same window as traces. The sweep runs in-process on the
-- startSweeper pattern (mastra/index.ts, brick H3); there is no cron job. app.runs is kept until the project's data is deleted.

CREATE TABLE IF NOT EXISTS app.runs (
  run_id         text PRIMARY KEY CHECK (length(run_id) BETWEEN 1 AND 200),
  project_id     text NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  workflow_id    text NOT NULL CHECK (length(workflow_id) BETWEEN 1 AND 200),
  run_kind       text NOT NULL CHECK (length(run_kind) BETWEEN 1 AND 40),
  trigger        text NOT NULL CHECK (trigger IN ('schedule','founder','resume','orchestrator','dev')),
  parent_run_id  text NULL CHECK (length(parent_run_id) BETWEEN 1 AND 200),
  module_run_id  text NULL CHECK (length(module_run_id) BETWEEN 1 AND 200),
  status         text NOT NULL CHECK (status IN ('running','suspended','success','failed','cancelled','abandoned')),
  stop_reason    text NULL CHECK (stop_reason ~ '^[a-z][a-z0-9_]{0,59}$'),
  counts         jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(counts) = 'object'),
  quote_usd      numeric(12,6) NULL CHECK (quote_usd >= 0),
  ceiling_usd    numeric(12,6) NULL CHECK (ceiling_usd >= 0),
  attempt        integer NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  started_at     timestamptz NOT NULL,
  finished_at    timestamptz NULL
);
CREATE INDEX IF NOT EXISTS runs_project_started_idx ON app.runs (project_id, started_at DESC);
CREATE INDEX IF NOT EXISTS runs_open_idx ON app.runs (status) WHERE status IN ('running','suspended');

CREATE TABLE IF NOT EXISTS app.run_steps (
  run_id      text NOT NULL REFERENCES app.runs(run_id) ON DELETE CASCADE,
  project_id  text NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  step_id     text NOT NULL CHECK (length(step_id) BETWEEN 1 AND 200),
  attempt     integer NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  status      text NOT NULL CHECK (status IN ('success','failed','suspended','running','waiting','paused','skipped','canceled')),
  started_at  timestamptz NULL,
  ended_at    timestamptz NULL,
  error_code  text NULL CHECK (error_code ~ '^[A-Za-z][A-Za-z0-9_]{0,79}$'),
  PRIMARY KEY (run_id, step_id, attempt)
);

-- Spend joins by the workflow run, additive and nullable (old rows keep NULL). ADD COLUMN does not fire the append-only trigger (0012 blocks UPDATE only).
ALTER TABLE app.spend_events ADD COLUMN IF NOT EXISTS wf_run_id text NULL;
CREATE INDEX IF NOT EXISTS spend_events_wf_run_idx ON app.spend_events (wf_run_id) WHERE wf_run_id IS NOT NULL;

CREATE OR REPLACE VIEW app.run_costs AS
  SELECT wf_run_id AS run_id, project_id,
         sum(usd) AS usd, sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens,
         count(*) FILTER (WHERE kind = 'model') AS model_calls,
         count(*) FILTER (WHERE kind = 'page')  AS pages,
         count(*) FILTER (WHERE kind = 'paid')  AS paid_calls
  FROM app.spend_events WHERE wf_run_id IS NOT NULL
  GROUP BY wf_run_id, project_id;
