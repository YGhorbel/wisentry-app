-- Brick 4: evidence ledger (X01). Idempotent; applied by `npm run db:migrate` (agents/scripts/migrate.ts, ledgered).
-- Every row is scoped by project_id and every link is a composite foreign key, so a row can never point into another project.
-- Stores source text and quotes (not emails). Retention and deletion by project: brick 8 (privacy).
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.ledger_sources (
  id           text        PRIMARY KEY CHECK (id ~ '^src_[a-z0-9]{20}$'),
  project_id   text        NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  url          text        NOT NULL,
  source_type  text        NOT NULL CHECK (source_type IN ('page','post','linkup','fixture')),
  fetched_at   timestamptz NOT NULL,
  published_at timestamptz,
  language     text,
  text         text        NOT NULL,
  text_hash    text        NOT NULL,
  thread_key   text        NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, id),
  UNIQUE (project_id, text_hash)
);

CREATE TABLE IF NOT EXISTS app.evidence (
  id           text        PRIMARY KEY CHECK (id ~ '^ev_[a-z0-9]{20}$'),
  project_id   text        NOT NULL,
  source_id    text        NOT NULL,
  quote        text        NOT NULL CHECK (length(quote) BETWEEN 1 AND 2000),
  span_start   integer     NOT NULL CHECK (span_start >= 0),
  span_end     integer     NOT NULL,
  kind         text        NOT NULL CHECK (kind IN ('observed','inferred','hypothesised')),
  language     text,
  published_at timestamptz,
  confidence   real        NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  counter_of   text,
  content_hash text        NOT NULL,
  embedding    vector(1024),
  embed_model  text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (span_end > span_start),
  UNIQUE (project_id, id),
  UNIQUE (project_id, content_hash),
  FOREIGN KEY (project_id, source_id) REFERENCES app.ledger_sources (project_id, id),
  FOREIGN KEY (project_id, counter_of) REFERENCES app.evidence (project_id, id)
);
-- Cosine search over embeddings; project filtering happens in the query (fine at this scale, revisit with partitions if one tenant dominates).
CREATE INDEX IF NOT EXISTS evidence_embedding_hnsw ON app.evidence USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS evidence_pending_idx ON app.evidence (created_at) WHERE embedding IS NULL;

CREATE TABLE IF NOT EXISTS app.claims (
  id           text        PRIMARY KEY CHECK (id ~ '^clm_[a-z0-9]{20}$'),
  project_id   text        NOT NULL,
  run_id       text        NOT NULL,
  text         text        NOT NULL CHECK (length(text) BETWEEN 1 AND 600),
  claim_type   text        NOT NULL CHECK (claim_type IN ('demand','objection','segment','competitor','fact')),
  strength     text        NOT NULL CHECK (strength IN ('strong','moderate','weak')),
  kind         text        NOT NULL CHECK (kind IN ('observed','inferred','hypothesised')),
  status       text        NOT NULL CHECK (status IN ('verified','downgraded','rejected','unverified')),
  evidence_ids jsonb       NOT NULL DEFAULT '[]'::jsonb, -- as cited, including ids that turned out unknown
  caveats      jsonb       NOT NULL DEFAULT '[]'::jsonb,
  reasons      jsonb       NOT NULL DEFAULT '[]'::jsonb,
  judge        jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, id)
);
CREATE INDEX IF NOT EXISTS claims_run_idx ON app.claims (project_id, run_id);

-- Only ids that exist in the same project are linked; unknown cited ids stay in claims.evidence_ids.
CREATE TABLE IF NOT EXISTS app.claim_evidence (
  project_id  text NOT NULL,
  claim_id    text NOT NULL,
  evidence_id text NOT NULL,
  PRIMARY KEY (claim_id, evidence_id),
  FOREIGN KEY (project_id, claim_id) REFERENCES app.claims (project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, evidence_id) REFERENCES app.evidence (project_id, id)
);
