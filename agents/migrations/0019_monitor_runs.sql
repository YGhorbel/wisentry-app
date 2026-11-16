-- Step J-d: one monitor run per project and day, and the alerts it raises. Numbers and ids only (themes are named by a short label elsewhere, never here).
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.monitor_runs (
  id          text        PRIMARY KEY CHECK (id ~ '^mrun_[a-z0-9]{20}$'),
  project_id  text        NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  run_key     text        NOT NULL,
  day         date        NOT NULL,
  status      text        NOT NULL CHECK (status IN ('running','done','failed','cancelled')),
  stop_reason text,
  attempt     integer     NOT NULL DEFAULT 1,
  counts      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  cost_usd    numeric(12,6),
  snapshot    jsonb,      -- the state of every theme and rule at the end of the run: what the next run is compared with
  started_at  timestamptz NOT NULL,
  finished_at timestamptz,
  UNIQUE (project_id, id),
  UNIQUE (project_id, run_key)
);
CREATE INDEX IF NOT EXISTS monitor_runs_day_idx ON app.monitor_runs (project_id, day);

CREATE TABLE IF NOT EXISTS app.monitor_alerts (
  id           text        PRIMARY KEY CHECK (id ~ '^alr_[a-z0-9]{20}$'),
  project_id   text        NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  run_id       text        NOT NULL,
  rule         text        NOT NULL CHECK (rule IN ('theme_recurring','theme_growing','visibility_drop','competitor_entered','competitor_event')),
  subject_kind text        NOT NULL CHECK (subject_kind IN ('theme','entity','event')),
  subject_id   text        NOT NULL CHECK (length(subject_id) BETWEEN 1 AND 200),
  day          date        NOT NULL,
  before       jsonb       NOT NULL,
  after        jsonb       NOT NULL,
  evidence_ids text[]      NOT NULL DEFAULT '{}',
  status       text        NOT NULL CHECK (status IN ('routed','counted','suppressed')),
  reason       text,
  created_at   timestamptz NOT NULL,
  UNIQUE (project_id, id),
  UNIQUE (project_id, rule, subject_id, day),
  FOREIGN KEY (project_id, run_id) REFERENCES app.monitor_runs (project_id, id)
);
CREATE INDEX IF NOT EXISTS monitor_alerts_recent_idx ON app.monitor_alerts (project_id, day);
