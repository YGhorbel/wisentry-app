-- Step S1 (crawl part): our own technical SEO crawl of a project's site. One run per crawl, its pages, and the issues found.
-- Page titles and descriptions are the site's own public text; no idea text or personal data is stored here.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.crawl_runs (
  id               text        PRIMARY KEY CHECK (id ~ '^crawl_[a-z0-9]{20}$'),
  project_id       text        NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  start_url        text        NOT NULL CHECK (length(start_url) <= 2000),
  origin           text        NOT NULL CHECK (length(origin) <= 300),
  page_cap         integer     NOT NULL CHECK (page_cap BETWEEN 1 AND 200),
  capped           boolean     NOT NULL,
  robots_found     boolean     NOT NULL,
  sitemap_urls     integer     NOT NULL CHECK (sitemap_urls >= 0),
  blocked_by_robots integer    NOT NULL CHECK (blocked_by_robots >= 0),
  errors           integer     NOT NULL CHECK (errors >= 0),
  warnings         integer     NOT NULL CHECK (warnings >= 0),
  infos            integer     NOT NULL CHECK (infos >= 0),
  started_at       timestamptz NOT NULL,
  finished_at      timestamptz NOT NULL,
  UNIQUE (project_id, id)
);
CREATE INDEX IF NOT EXISTS crawl_runs_project_idx ON app.crawl_runs (project_id, finished_at DESC);

CREATE TABLE IF NOT EXISTS app.crawl_pages (
  project_id     text    NOT NULL,
  run_id         text    NOT NULL,
  url            text    NOT NULL CHECK (length(url) <= 2000),
  status         integer NOT NULL CHECK (status BETWEEN 0 AND 599),
  failure        text    CHECK (failure IS NULL OR length(failure) <= 40),
  final_url      text    CHECK (final_url IS NULL OR length(final_url) <= 2000),
  redirect_chain text[]  NOT NULL DEFAULT '{}',
  title          text    NOT NULL CHECK (length(title) <= 1000),
  description    text    NOT NULL CHECK (length(description) <= 2000),
  canonical      text    CHECK (canonical IS NULL OR length(canonical) <= 2000),
  h1_count       integer NOT NULL CHECK (h1_count >= 0),
  noindex        boolean NOT NULL,
  in_sitemap     boolean NOT NULL,
  link_count     integer NOT NULL CHECK (link_count >= 0),
  PRIMARY KEY (run_id, url),
  FOREIGN KEY (project_id, run_id) REFERENCES app.crawl_runs (project_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS app.crawl_issues (
  project_id text    NOT NULL,
  run_id     text    NOT NULL,
  seq        integer NOT NULL CHECK (seq >= 0),
  kind       text    NOT NULL CHECK (length(kind) <= 40),
  severity   text    NOT NULL CHECK (severity IN ('error','warning','info')),
  page_url   text    NOT NULL CHECK (length(page_url) <= 2000),
  detail     text    CHECK (detail IS NULL OR length(detail) <= 2000),
  PRIMARY KEY (run_id, seq),
  FOREIGN KEY (project_id, run_id) REFERENCES app.crawl_runs (project_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS crawl_issues_kind_idx ON app.crawl_issues (project_id, run_id, severity);
