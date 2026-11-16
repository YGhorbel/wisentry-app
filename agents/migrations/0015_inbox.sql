-- Brick 8d (P10, rule P4): one approval inbox. Every wait for a person is a row: what is waiting (gate), the numbers behind it (detail, ids and numbers only,
-- never text), and how to continue it (resume). Idempotent.
CREATE SCHEMA IF NOT EXISTS app;
CREATE TABLE IF NOT EXISTS app.inbox_items (
  id          text PRIMARY KEY CHECK (id ~ '^inb_[a-z0-9]{20}$'),
  project_id  text NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  gate        text NOT NULL CHECK (gate IN ('quote','monthly_cap','brief_change')),
  detail      jsonb NOT NULL DEFAULT '{}',
  resume      jsonb NOT NULL,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved','declined','expired','cancelled')),
  run_kind    text NOT NULL CHECK (length(run_kind) BETWEEN 1 AND 40),
  run_id      text NOT NULL CHECK (length(run_id) BETWEEN 1 AND 200),
  created_at  timestamptz NOT NULL,
  expires_at  timestamptz NOT NULL,
  decided_at  timestamptz,
  decided_by  text,
  UNIQUE (project_id, run_kind, run_id, gate)
);
CREATE INDEX IF NOT EXISTS inbox_items_open_idx ON app.inbox_items (project_id, status, created_at);
