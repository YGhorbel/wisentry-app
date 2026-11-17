-- Step S1 (Bing part): what Bing Webmaster Tools showed for a project's site over a date range.
-- Queries are search terms people typed, public aggregates only: no user ids, no idea text, no API key.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.bing_pulls (
  id         text        PRIMARY KEY CHECK (id ~ '^bing_[a-z0-9]{20}$'),
  project_id text        NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  site_url   text        NOT NULL CHECK (length(site_url) <= 300),
  start_date date        NOT NULL,
  end_date   date        NOT NULL,
  pulled_at  timestamptz NOT NULL,
  UNIQUE (project_id, id)
);
CREATE INDEX IF NOT EXISTS bing_pulls_project_idx ON app.bing_pulls (project_id, pulled_at DESC);

CREATE TABLE IF NOT EXISTS app.bing_rows (
  project_id  text             NOT NULL,
  pull_id     text             NOT NULL,
  dimension   text             NOT NULL CHECK (dimension IN ('query','page')),
  key         text             NOT NULL CHECK (length(key) <= 2000),
  clicks      double precision NOT NULL CHECK (clicks >= 0),
  impressions double precision NOT NULL CHECK (impressions >= 0),
  ctr         double precision NOT NULL,
  position    double precision NOT NULL,
  PRIMARY KEY (pull_id, dimension, key),
  FOREIGN KEY (project_id, pull_id) REFERENCES app.bing_pulls (project_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS app.bing_sitemaps (
  project_id   text    NOT NULL,
  pull_id      text    NOT NULL,
  url          text    NOT NULL CHECK (length(url) <= 2000),
  type         text,
  status       text,
  last_crawled text,
  url_count    integer NOT NULL CHECK (url_count >= 0),
  PRIMARY KEY (pull_id, url),
  FOREIGN KEY (project_id, pull_id) REFERENCES app.bing_pulls (project_id, id) ON DELETE CASCADE
);
