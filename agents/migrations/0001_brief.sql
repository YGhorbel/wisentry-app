-- Brick 2: Brief versions and fetch cache. Idempotent; applied by `npm run db:migrate`.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.briefs (
  id          bigserial PRIMARY KEY,
  project_id  text        NOT NULL,
  version     integer     NOT NULL CHECK (version >= 1),
  content     jsonb       NOT NULL,
  created_by  text        NOT NULL CHECK (created_by IN ('site','user','guide','inference')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, version)
);

-- Cleaned page text only (never raw HTML), keyed by URL hash, short retention.
CREATE TABLE IF NOT EXISTS app.fetch_cache (
  url_hash     text PRIMARY KEY,
  fetched_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  outcome      text NOT NULL,
  cleaned_text text,
  text_hash    text,
  page_lang    text
);
CREATE INDEX IF NOT EXISTS fetch_cache_expires_idx ON app.fetch_cache (expires_at);
