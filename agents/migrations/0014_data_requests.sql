-- Brick 8c (P11): a receipt for each data request. The project is stored as a short hash, and the counts are numbers: nothing that identifies the founder or the idea.
CREATE SCHEMA IF NOT EXISTS app;
CREATE TABLE IF NOT EXISTS app.data_requests (
  id            bigserial PRIMARY KEY,
  project_hash  text NOT NULL CHECK (length(project_hash) = 16),
  kind          text NOT NULL CHECK (kind IN ('delete','export')),
  requested_at  timestamptz NOT NULL,
  done_at       timestamptz,
  counts        jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS data_requests_hash_idx ON app.data_requests (project_hash);
