-- A6 v1: which visibility prompt each Search Console query matches (word overlap, no model).
-- One row per query per pull per method. Unmatched queries are kept (matched = false, prompt_id NULL, best score) so none is dropped.
-- Queries are public search terms, no idea text. Idempotent; applied by `npm run db:migrate`.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.gsc_prompt_matches (
  project_id text             NOT NULL,
  pull_id    text             NOT NULL,
  method     text             NOT NULL CHECK (length(method) BETWEEN 1 AND 60),
  query      text             NOT NULL CHECK (length(query) <= 2000),
  prompt_id  text             CHECK (prompt_id IS NULL OR length(prompt_id) BETWEEN 1 AND 100),
  score      double precision NOT NULL CHECK (score >= 0 AND score <= 1),
  matched    boolean          NOT NULL,
  PRIMARY KEY (pull_id, method, query),
  FOREIGN KEY (project_id, pull_id) REFERENCES app.gsc_pulls (project_id, id) ON DELETE CASCADE,
  CHECK (matched = (prompt_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS gsc_prompt_matches_prompt_idx ON app.gsc_prompt_matches (project_id, prompt_id) WHERE prompt_id IS NOT NULL;
