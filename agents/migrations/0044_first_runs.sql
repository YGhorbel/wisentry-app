-- A3: a project's first run after onboarding (seed, crawl, Search Console), one row per project. Idempotent.
-- The primary key is the claim: a second finalize, a reload or a double confirm finds the row and starts nothing.
-- steps holds fixed step codes only (done, skipped, failed and a short code), never error text, URLs or Brief values.
-- Numbered 0044 so the C line's 0041 to 0043 can land in front of it.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.first_runs (
  project_id   text        PRIMARY KEY CHECK (length(project_id) BETWEEN 1 AND 64),
  status       text        NOT NULL CHECK (status IN ('running','done','failed')),
  steps        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
