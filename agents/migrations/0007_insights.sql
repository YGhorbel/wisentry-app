-- Brick 6: Insight modes (I10), themes (I01). Idempotent; applied by `npm run db:migrate` (agents/scripts/migrate.ts, ledgered).
-- Every table is keyed by project_id; links are composite foreign keys, so a row can never point into another project.
-- No evidence text is stored here: themes hold evidence ids, insights hold claim ids (text lives in app.claims / app.ledger_sources).
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.insight_runs (
  id            text        PRIMARY KEY CHECK (id ~ '^irun_[a-z0-9]{20}$'),
  project_id    text        NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  mode          text        NOT NULL CHECK (mode IN ('explore','segments','objections')),
  status        text        NOT NULL CHECK (status IN ('running','suspended','done','cancelled','failed')),
  stop_reason   text,
  quote         jsonb,
  counts        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  calls         integer     NOT NULL DEFAULT 0,
  input_tokens  integer     NOT NULL DEFAULT 0,
  output_tokens integer     NOT NULL DEFAULT 0,
  cost_usd      numeric(12,6),
  gaps          jsonb       NOT NULL DEFAULT '[]'::jsonb, -- rule names and ids only
  started_at    timestamptz NOT NULL,
  finished_at   timestamptz,
  UNIQUE (project_id, id)
);
CREATE INDEX IF NOT EXISTS insight_runs_started_idx ON app.insight_runs (project_id, started_at);

CREATE TABLE IF NOT EXISTS app.insight_themes (
  id           text    PRIMARY KEY CHECK (id ~ '^thm_[a-z0-9]{20}$'),
  project_id   text    NOT NULL,
  run_id       text    NOT NULL,
  label        text    CHECK (label IS NULL OR length(label) <= 60),
  evidence_ids jsonb   NOT NULL,
  size         integer NOT NULL CHECK (size >= 3),
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, run_id) REFERENCES app.insight_runs (project_id, id)
);
CREATE INDEX IF NOT EXISTS insight_themes_run_idx ON app.insight_themes (project_id, run_id);

CREATE TABLE IF NOT EXISTS app.insights (
  id         text PRIMARY KEY CHECK (id ~ '^ins_[a-z0-9]{20}$'),
  project_id text NOT NULL,
  run_id     text NOT NULL,
  type       text NOT NULL CHECK (type IN ('segment','objection','demand','competitor')),
  claim_id   text NOT NULL,
  theme_id   text,
  confidence text NOT NULL CHECK (confidence IN ('high','medium','low')),
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, run_id) REFERENCES app.insight_runs (project_id, id),
  FOREIGN KEY (project_id, claim_id) REFERENCES app.claims (project_id, id),
  FOREIGN KEY (project_id, theme_id) REFERENCES app.insight_themes (project_id, id)
);
CREATE INDEX IF NOT EXISTS insights_run_idx ON app.insights (project_id, run_id);

-- Window filter for filtered evidence search (insight tools).
CREATE INDEX IF NOT EXISTS evidence_project_published_idx ON app.evidence (project_id, published_at);
