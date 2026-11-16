-- Brick 8b (D3 part 1): who owns which project, and which privacy terms a user accepted. Ids and versions only. Idempotent.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.projects (
  id             text PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 200),
  owner_user_id  text NOT NULL CHECK (length(owner_user_id) BETWEEN 1 AND 200),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS projects_owner_idx ON app.projects (owner_user_id);

CREATE TABLE IF NOT EXISTS app.consents (
  user_id       text NOT NULL CHECK (length(user_id) BETWEEN 1 AND 200),
  kind          text NOT NULL CHECK (kind IN ('privacy')),
  version       text NOT NULL CHECK (length(version) BETWEEN 1 AND 40),
  granted_at    timestamptz NOT NULL,
  withdrawn_at  timestamptz,
  PRIMARY KEY (user_id, kind, version)
);
