-- Brick 5: Listener (D04). Idempotent; applied by `npm run db:migrate` (agents/scripts/migrate.ts, ledgered).
-- Every table is keyed by project_id; links are composite foreign keys, so a row can never point into another project.
-- Post text is NOT stored here: it lives in app.ledger_sources.text. No author column exists on purpose (privacy).
-- The brief's UNIQUE(source, external_id) is widened to include the project: one thread can matter to two projects.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.listener_runs (
  id            text        PRIMARY KEY CHECK (id ~ '^run_[a-z0-9]{20}$'),
  project_id    text        NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  run_key       text        NOT NULL,
  window_from   timestamptz NOT NULL,
  window_to     timestamptz NOT NULL,
  status        text        NOT NULL CHECK (status IN ('running','done','cancelled','failed')),
  stop_reason   text,
  lease_until   timestamptz NOT NULL,
  started_at    timestamptz NOT NULL,
  finished_at   timestamptz,
  counts        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  calls         integer     NOT NULL DEFAULT 0,
  input_tokens  integer     NOT NULL DEFAULT 0,
  output_tokens integer     NOT NULL DEFAULT 0,
  cost_usd      numeric(12,6),
  quote         jsonb,
  log           jsonb       NOT NULL DEFAULT '[]'::jsonb, -- rule names and counts only
  CHECK (window_to >= window_from),
  UNIQUE (project_id, id),
  UNIQUE (project_id, run_key)
);
CREATE INDEX IF NOT EXISTS listener_runs_started_idx ON app.listener_runs (project_id, started_at);

CREATE TABLE IF NOT EXISTS app.listener_jobs (
  project_id text    NOT NULL,
  run_id     text    NOT NULL,
  job_key    text    NOT NULL,
  query_hash text    NOT NULL,
  source     text    NOT NULL,
  page       integer NOT NULL CHECK (page >= 0),
  status     text    NOT NULL CHECK (status IN ('done','failed','blocked','skipped')),
  new_rows   integer NOT NULL DEFAULT 0,
  fetched    integer NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, job_key),
  FOREIGN KEY (project_id, run_id) REFERENCES app.listener_runs (project_id, id)
);

CREATE TABLE IF NOT EXISTS app.listener_posts (
  id               text        PRIMARY KEY CHECK (id ~ '^pst_[a-z0-9]{20}$'),
  project_id       text        NOT NULL,
  source           text        NOT NULL,
  external_id      text        NOT NULL,
  url              text        NOT NULL,
  url_hash         text        NOT NULL,
  text_hash        text        NOT NULL,
  near_hash        text        NOT NULL CHECK (near_hash ~ '^[0-9a-f]{16}$'),
  kind             text        NOT NULL CHECK (kind IN ('pain','hiring','funding','mention')),
  community        text,
  engagement       jsonb,
  title            text        NOT NULL CHECK (length(title) <= 300),
  language         text        NOT NULL,
  region           text,
  thread_type      text        NOT NULL CHECK (thread_type IN ('thread','comment')),
  posted_at        timestamptz,
  age_basis        text        NOT NULL CHECK (age_basis IN ('source','page_text','id_estimate','unknown')),
  first_seen_at    timestamptz NOT NULL,
  ledger_source_id text,
  UNIQUE (project_id, id),
  UNIQUE (project_id, source, external_id),
  FOREIGN KEY (project_id, ledger_source_id) REFERENCES app.ledger_sources (project_id, id)
);
CREATE INDEX IF NOT EXISTS listener_posts_url_idx ON app.listener_posts (project_id, url_hash);
CREATE INDEX IF NOT EXISTS listener_posts_near_idx ON app.listener_posts (project_id, near_hash);

CREATE TABLE IF NOT EXISTS app.listener_signals (
  project_id      text        NOT NULL,
  post_id         text        NOT NULL,
  label           text        NOT NULL CHECK (label IN ('request','complaint','switching','question','other')),
  intent_strength text        NOT NULL CHECK (intent_strength IN ('high','medium','low','none')),
  fit             boolean     NOT NULL,
  reason          text        NOT NULL CHECK (length(reason) <= 200),
  model           text        NOT NULL,
  cache_key       text        NOT NULL,
  evidence_id     text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, post_id),
  FOREIGN KEY (project_id, post_id) REFERENCES app.listener_posts (project_id, id),
  FOREIGN KEY (project_id, evidence_id) REFERENCES app.evidence (project_id, id)
);

CREATE TABLE IF NOT EXISTS app.classifier_cache (
  project_id text        NOT NULL,
  cache_key  text        NOT NULL,
  model      text        NOT NULL,
  output     jsonb       NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, cache_key)
);
