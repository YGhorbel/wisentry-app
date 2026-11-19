-- Competitor page watch v1. One row per watched competitor page; the page text lives in the ledger (last_source_id), never here.
-- Migration 0033 belongs to feat/gtm-crawler-audit (AI crawler audit), so this one is 0034.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.page_watches (
  id              text        PRIMARY KEY CHECK (id ~ '^pw_[a-z0-9]{20}$'),
  project_id      text        NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  entity_id       text        NOT NULL,
  url             text        NOT NULL CHECK (length(url) BETWEEN 9 AND 500 AND url LIKE 'https://%'),
  status          text        NOT NULL DEFAULT 'active' CHECK (status IN ('active','js_shell','fetch_failed')),
  last_checked_at timestamptz,
  last_text_hash  text        CHECK (last_text_hash IS NULL OR length(last_text_hash) = 64),
  last_source_id  text,
  last_truncated  boolean,
  created_at      timestamptz NOT NULL,
  UNIQUE (project_id, id),
  UNIQUE (project_id, url),
  FOREIGN KEY (project_id, entity_id) REFERENCES app.vis_entities (project_id, id) ON DELETE CASCADE
);

-- market_events.kind gains 'page_change'. The inline check from 0021 has the default name.
ALTER TABLE app.market_events DROP CONSTRAINT IF EXISTS market_events_kind_check;
ALTER TABLE app.market_events ADD CONSTRAINT market_events_kind_check CHECK (kind IN ('funding','launch','pricing','other','page_change'));
