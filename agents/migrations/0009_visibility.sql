-- V2-a: AI visibility core. Idempotent; applied by `npm run db:migrate` (agents/scripts/migrate.ts, ledgered).
-- Every table is keyed by project_id; links are composite foreign keys, so a row can never point into another project.
-- Inspiration (ideas only, no code): Elmo (MIT). Answers are append-only; mentions are versioned by judge so history can be re-judged.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.vis_settings (
  project_id           text PRIMARY KEY CHECK (length(project_id) BETWEEN 1 AND 200),
  engines              text[]       NOT NULL DEFAULT '{}',
  cadence              text         NOT NULL DEFAULT 'weekly' CHECK (cadence IN ('daily','weekly')),
  timezone             text         NOT NULL DEFAULT 'UTC',
  max_usd_run          numeric(8,4) NOT NULL DEFAULT 0.50 CHECK (max_usd_run >= 0),
  max_usd_month        numeric(8,2) NOT NULL DEFAULT 10.00 CHECK (max_usd_month >= 0),
  paused               boolean      NOT NULL DEFAULT false,
  seeded_brief_version integer,
  updated_at           timestamptz  NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.vis_entities (
  id          text PRIMARY KEY CHECK (id ~ '^ent_[a-z0-9]{20}$'),
  project_id  text NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  kind        text NOT NULL CHECK (kind IN ('brand','competitor')),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  domains     text[] NOT NULL DEFAULT '{}',
  aliases     text[] NOT NULL DEFAULT '{}',
  entity_key  text NOT NULL CHECK (length(entity_key) BETWEEN 1 AND 200),
  source      text NOT NULL CHECK (source IN ('brief','user','suggested')),
  enabled     boolean NOT NULL DEFAULT true,
  UNIQUE (project_id, id),
  UNIQUE (project_id, entity_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS vis_entities_one_brand ON app.vis_entities (project_id) WHERE kind = 'brand';

CREATE TABLE IF NOT EXISTS app.vis_prompts (
  id           text PRIMARY KEY CHECK (id ~ '^prm_[a-z0-9]{20}$'),
  project_id   text NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  text         text NOT NULL CHECK (length(text) BETWEEN 1 AND 400),
  text_hash    text NOT NULL,
  tags         text[] NOT NULL DEFAULT '{}',
  system_tags  text[] NOT NULL DEFAULT '{}',
  source       text NOT NULL CHECK (source IN ('brief','user','suggested')),
  enabled      boolean NOT NULL DEFAULT true,
  language     text,
  country      text,
  UNIQUE (project_id, id),
  UNIQUE (project_id, text_hash)
);

CREATE TABLE IF NOT EXISTS app.vis_runs (
  id           text PRIMARY KEY CHECK (id ~ '^vrun_[a-z0-9]{20}$'),
  project_id   text NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  run_key      text NOT NULL,
  triggered_by text NOT NULL CHECK (triggered_by IN ('schedule','manual')),
  status       text NOT NULL CHECK (status IN ('running','done','failed','capped','cancelled')),
  stop_reason  text,
  attempt      integer NOT NULL DEFAULT 1,
  quote        jsonb,
  cost_usd     numeric(12,6),
  counts       jsonb NOT NULL DEFAULT '{}'::jsonb, -- reason ids and counts only
  started_at   timestamptz NOT NULL,
  finished_at  timestamptz,
  UNIQUE (project_id, id),
  UNIQUE (project_id, run_key)
);
CREATE INDEX IF NOT EXISTS vis_runs_started_idx ON app.vis_runs (project_id, started_at);

CREATE TABLE IF NOT EXISTS app.vis_answers (
  id            text PRIMARY KEY CHECK (id ~ '^ans_[a-z0-9]{20}$'),
  project_id    text NOT NULL,
  run_id        text NOT NULL,
  prompt_id     text NOT NULL,
  engine_id     text NOT NULL CHECK (length(engine_id) BETWEEN 1 AND 40),
  surface       text NOT NULL CHECK (surface IN ('api','scraped')),
  model_version text NOT NULL DEFAULT '',
  job_key       text NOT NULL,
  asked_at      timestamptz NOT NULL,
  day           date NOT NULL,
  status        text NOT NULL CHECK (status IN ('ok','failed','skipped')),
  reason_id     text,
  text          text NOT NULL DEFAULT '' CHECK (length(text) <= 20000),
  text_hash     text NOT NULL DEFAULT '',
  citations     jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{url,title,domain,index}], stored now for V3
  sources       jsonb NOT NULL DEFAULT '[]'::jsonb,   -- retrieved but not cited, when the API returns them
  search_queries text[] NOT NULL DEFAULT '{}',        -- fan-out queries as the engine reported them, for V3
  input_tokens  integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  cost_usd      numeric(12,6) NOT NULL DEFAULT 0,
  judge_status  text NOT NULL DEFAULT 'pending' CHECK (judge_status IN ('pending','judged','unjudged')),
  judge_version text,
  FOREIGN KEY (project_id, run_id) REFERENCES app.vis_runs (project_id, id),
  FOREIGN KEY (project_id, prompt_id) REFERENCES app.vis_prompts (project_id, id),
  UNIQUE (project_id, id),
  UNIQUE (project_id, job_key)
);
CREATE INDEX IF NOT EXISTS vis_answers_day_idx ON app.vis_answers (project_id, day);
CREATE INDEX IF NOT EXISTS vis_answers_judge_idx ON app.vis_answers (project_id, judge_status);

-- Append-only: what the engine said never changes. Only the judge fields may be updated after insert.
CREATE OR REPLACE FUNCTION app.vis_answers_append_only() RETURNS trigger AS $$
BEGIN
  IF NEW.text IS DISTINCT FROM OLD.text OR NEW.text_hash IS DISTINCT FROM OLD.text_hash OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.citations IS DISTINCT FROM OLD.citations OR NEW.sources IS DISTINCT FROM OLD.sources
     OR NEW.search_queries IS DISTINCT FROM OLD.search_queries OR NEW.job_key IS DISTINCT FROM OLD.job_key
     OR NEW.engine_id IS DISTINCT FROM OLD.engine_id OR NEW.prompt_id IS DISTINCT FROM OLD.prompt_id
     OR NEW.cost_usd IS DISTINCT FROM OLD.cost_usd OR NEW.day IS DISTINCT FROM OLD.day THEN
    RAISE EXCEPTION 'vis_answers is append-only (only judge_status and judge_version may change)';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS vis_answers_append_only ON app.vis_answers;
CREATE TRIGGER vis_answers_append_only BEFORE UPDATE ON app.vis_answers FOR EACH ROW EXECUTE FUNCTION app.vis_answers_append_only();

CREATE TABLE IF NOT EXISTS app.vis_mentions (
  project_id    text NOT NULL,
  answer_id     text NOT NULL,
  entity_id     text NOT NULL,
  judge_version text NOT NULL,
  verdict       text NOT NULL CHECK (verdict IN ('positive','neutral','negative','mixed','other_meaning','other_company','no_info')),
  mentioned     boolean NOT NULL,
  position      smallint CHECK (position >= 1),
  quote_start   integer,
  quote_end     integer,
  quote         text CHECK (length(quote) <= 2000),
  judge_kind    text NOT NULL CHECK (judge_kind IN ('llm','jev')),
  judge_model   text NOT NULL,
  confidence    real CHECK (confidence BETWEEN 0 AND 1),
  PRIMARY KEY (answer_id, entity_id, judge_version),
  FOREIGN KEY (project_id, answer_id) REFERENCES app.vis_answers (project_id, id),
  FOREIGN KEY (project_id, entity_id) REFERENCES app.vis_entities (project_id, id) ON DELETE CASCADE,
  CHECK (mentioned = (verdict IN ('positive','neutral','negative','mixed'))),
  CHECK ((quote_start IS NULL) = (quote_end IS NULL))
);
CREATE INDEX IF NOT EXISTS vis_mentions_entity_idx ON app.vis_mentions (project_id, entity_id);

-- Daily counts, rebuilt per (project, day) in one transaction after a run. One writer per project (the lease), so no outbox.
CREATE TABLE IF NOT EXISTS app.vis_daily (
  project_id   text NOT NULL,
  day          date NOT NULL,
  engine_id    text NOT NULL,
  prompt_id    text NOT NULL,
  entity_id    text NOT NULL,
  answers      integer NOT NULL DEFAULT 0,
  mentioned    integer NOT NULL DEFAULT 0,
  position_sum integer NOT NULL DEFAULT 0,
  positioned   integer NOT NULL DEFAULT 0,
  positive     integer NOT NULL DEFAULT 0,
  neutral      integer NOT NULL DEFAULT 0,
  mixed        integer NOT NULL DEFAULT 0,
  negative     integer NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, day, engine_id, prompt_id, entity_id),
  FOREIGN KEY (project_id, entity_id) REFERENCES app.vis_entities (project_id, id) ON DELETE CASCADE,
  CHECK (positive + neutral + mixed + negative = mentioned)
);

-- P5: one lock helper for every scheduled workflow. A lease, not a session lock: no pooled connection is pinned for minutes.
CREATE TABLE IF NOT EXISTS app.project_leases (
  project_id  text NOT NULL,
  workflow    text NOT NULL,
  holder      text NOT NULL,
  lease_until timestamptz NOT NULL,
  PRIMARY KEY (project_id, workflow)
);
