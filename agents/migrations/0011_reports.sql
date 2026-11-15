-- Brick 7: Evidence Report (R01). Idempotent; applied by `npm run db:migrate` (agents/scripts/migrate.ts, ledgered).
-- Every table is keyed by project_id. A section is saved as it finishes, so a reload shows what exists so far.
-- Sentences hold claim ids (text of the evidence stays in app.claims / app.ledger_sources). Feedback has no free text.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.reports (
  id               text        PRIMARY KEY CHECK (id ~ '^rpt_[a-z0-9]{20}$'),
  project_id       text        NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  status           text        NOT NULL CHECK (status IN ('running','done','failed')),
  brief_version_id text,
  insight_run_ids  jsonb       NOT NULL DEFAULT '[]'::jsonb,
  contradictions   jsonb       NOT NULL DEFAULT '[]'::jsonb,
  gaps             jsonb       NOT NULL DEFAULT '[]'::jsonb, -- reason ids and claim ids only
  readthrough      text        NOT NULL DEFAULT 'pending' CHECK (readthrough IN ('applied','skipped','reverted','pending')),
  counts           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  cost_usd         numeric(12,6),
  started_at       timestamptz NOT NULL,
  finished_at      timestamptz,
  UNIQUE (project_id, id)
);
CREATE INDEX IF NOT EXISTS reports_project_idx ON app.reports (project_id, started_at);

CREATE TABLE IF NOT EXISTS app.report_sections (
  report_id  text        NOT NULL,
  project_id text        NOT NULL,
  section_id text        NOT NULL CHECK (section_id IN ('executive','audience','geography','demand_objections','experiments','evidence')),
  status     text        NOT NULL CHECK (status IN ('ready','gap','failed')),
  body       jsonb       NOT NULL,
  saved_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (report_id, section_id),
  FOREIGN KEY (project_id, report_id) REFERENCES app.reports (project_id, id)
);

CREATE TABLE IF NOT EXISTS app.report_feedback (
  id         bigserial   PRIMARY KEY,
  report_id  text        NOT NULL,
  project_id text        NOT NULL,
  section_id text        NOT NULL CHECK (section_id IN ('executive','audience','geography','demand_objections','experiments','evidence')),
  value      text        NOT NULL CHECK (value IN ('up','down')),
  reason     text        CHECK (reason IS NULL OR reason IN ('wrong','unclear','not_useful','missing')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (project_id, report_id) REFERENCES app.reports (project_id, id)
);
CREATE INDEX IF NOT EXISTS report_feedback_report_idx ON app.report_feedback (project_id, report_id);
