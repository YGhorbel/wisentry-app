-- Step J-f: news and launches about tracked competitors, read from cleared feeds. One row per article (project + address hash).
-- The article's words live in the ledger (a source and an evidence row); this table holds ids, a coarse kind, a day, and for funding the amount and round named in the title.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.market_events (
  id          text        PRIMARY KEY CHECK (id ~ '^evt_[a-z0-9]{20}$'),
  project_id  text        NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  kind        text        NOT NULL CHECK (kind IN ('funding','launch','pricing','other')),
  entity_id   text        NOT NULL,
  evidence_id text        NOT NULL,
  source_id   text        NOT NULL,
  day         date        NOT NULL,
  url_hash    text        NOT NULL,
  feed_id     text        NOT NULL CHECK (length(feed_id) BETWEEN 1 AND 60),
  amount      text        CHECK (amount IS NULL OR length(amount) <= 40),
  round       text        CHECK (round IS NULL OR length(round) <= 40),
  created_at  timestamptz NOT NULL,
  UNIQUE (project_id, id),
  UNIQUE (project_id, url_hash),
  FOREIGN KEY (project_id, entity_id) REFERENCES app.vis_entities (project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, evidence_id) REFERENCES app.evidence (project_id, id)
);
CREATE INDEX IF NOT EXISTS market_events_day_idx ON app.market_events (project_id, day);
