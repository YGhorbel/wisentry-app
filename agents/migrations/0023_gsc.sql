-- Step S1 (Search Console part): what Google Search Console showed for a project's property over a date range.
-- Queries are search terms people typed, public aggregates only: no user ids, no idea text, no tokens or keys.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.gsc_pulls (
  id         text        PRIMARY KEY CHECK (id ~ '^gsc_[a-z0-9]{20}$'),
  project_id text        NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  site_url   text        NOT NULL CHECK (length(site_url) <= 300),
  start_date date        NOT NULL,
  end_date   date        NOT NULL,
  pulled_at  timestamptz NOT NULL,
  UNIQUE (project_id, id)
);
CREATE INDEX IF NOT EXISTS gsc_pulls_project_idx ON app.gsc_pulls (project_id, pulled_at DESC);

CREATE TABLE IF NOT EXISTS app.gsc_rows (
  project_id  text             NOT NULL,
  pull_id     text             NOT NULL,
  dimension   text             NOT NULL CHECK (dimension IN ('query','page')),
  key         text             NOT NULL CHECK (length(key) <= 2000),
  clicks      double precision NOT NULL CHECK (clicks >= 0),
  impressions double precision NOT NULL CHECK (impressions >= 0),
  ctr         double precision NOT NULL,
  position    double precision NOT NULL,
  PRIMARY KEY (pull_id, dimension, key),
  FOREIGN KEY (project_id, pull_id) REFERENCES app.gsc_pulls (project_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS app.gsc_sitemaps (
  project_id      text    NOT NULL,
  pull_id         text    NOT NULL,
  path            text    NOT NULL CHECK (length(path) <= 2000),
  last_submitted  text,
  last_downloaded text,
  is_pending      boolean NOT NULL,
  warnings        integer NOT NULL CHECK (warnings >= 0),
  errors          integer NOT NULL CHECK (errors >= 0),
  submitted       integer NOT NULL CHECK (submitted >= 0),
  indexed         integer NOT NULL CHECK (indexed >= 0),
  PRIMARY KEY (pull_id, path),
  FOREIGN KEY (project_id, pull_id) REFERENCES app.gsc_pulls (project_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS app.gsc_inspections (
  project_id       text NOT NULL,
  pull_id          text NOT NULL,
  url              text NOT NULL CHECK (length(url) <= 2000),
  verdict          text NOT NULL CHECK (length(verdict) <= 40),
  coverage_state   text,
  robots_txt_state text,
  indexing_state   text,
  page_fetch_state text,
  last_crawl_time  text,
  google_canonical text,
  user_canonical   text,
  PRIMARY KEY (pull_id, url),
  FOREIGN KEY (project_id, pull_id) REFERENCES app.gsc_pulls (project_id, id) ON DELETE CASCADE
);
