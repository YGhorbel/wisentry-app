-- D3 sign-in (dev and docker compose): magic-link users and their one-time login tokens. Idempotent.
-- Only the sha256 of a token is stored; a token is spent once (used_at) and expires after a few minutes. No project_id here: a user's project is
-- app.projects.id = 'proj-' || app.users.id, owned through app.projects.owner_user_id.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.users (
  id          text PRIMARY KEY CHECK (id ~ '^u_[A-Za-z0-9_-]{22}$'),
  email       text NOT NULL UNIQUE CHECK (length(email) BETWEEN 3 AND 254 AND email = lower(email)),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.login_tokens (
  token_hash  text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  email       text NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_tokens_email_idx ON app.login_tokens (email) WHERE used_at IS NULL;
CREATE INDEX IF NOT EXISTS login_tokens_expires_idx ON app.login_tokens (expires_at);
