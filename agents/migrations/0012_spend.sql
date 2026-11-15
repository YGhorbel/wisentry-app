-- Brick 8a (P07): the spend record and monthly limits. Ids and numbers only, never text. Idempotent; applied by `npm run db:migrate`.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.spend_events (
  id             bigserial PRIMARY KEY,
  project_id     text NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  run_kind       text NOT NULL CHECK (length(run_kind) BETWEEN 1 AND 40),
  run_id         text NOT NULL CHECK (length(run_id) BETWEEN 1 AND 200),
  kind           text NOT NULL CHECK (kind IN ('model','page','paid','embed')),
  model_id       text,
  input_tokens   integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens  integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  usd            numeric(12,6) NOT NULL CHECK (usd >= 0),
  at             timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS spend_events_project_idx ON app.spend_events (project_id, at);
CREATE INDEX IF NOT EXISTS spend_events_at_idx ON app.spend_events (at);

-- Updates are refused: spend history is never edited. Rows can still be deleted (brick 8c deletes a project's rows when its data is deleted).
CREATE OR REPLACE FUNCTION app.spend_events_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'spend_events is append-only';
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS spend_events_append_only ON app.spend_events;
CREATE TRIGGER spend_events_append_only BEFORE UPDATE ON app.spend_events FOR EACH ROW EXECUTE FUNCTION app.spend_events_append_only();

CREATE TABLE IF NOT EXISTS app.project_limits (
  project_id     text PRIMARY KEY CHECK (length(project_id) BETWEEN 1 AND 200),
  max_usd_month  numeric(10,2) NOT NULL CHECK (max_usd_month >= 0),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- One open hold per run: the dollars a run may still spend. Expired holds are ignored.
CREATE TABLE IF NOT EXISTS app.spend_holds (
  run_id      text PRIMARY KEY CHECK (length(run_id) BETWEEN 1 AND 200),
  project_id  text NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  usd         numeric(12,6) NOT NULL CHECK (usd >= 0),
  expires_at  timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS spend_holds_project_idx ON app.spend_holds (project_id);
