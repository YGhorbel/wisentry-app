-- Local embedder (free mode): every stored vector names the embedder that made it (model id, version, size), and vectors of two
-- embedders are never compared. Idempotent; applied by `npm run db:migrate` (agents/scripts/migrate.ts, ledgered).
-- One column per size, each with its own HNSW index: `embedding` (1024, Bedrock Cohere Embed v4, D12) and `embedding_768` (the local
-- Snowflake arctic-embed-m-v2.0 int8). A row holds at most one vector. Monitor themes keep their centre in the same way.
-- Backfill rule: every vector written before this migration came from the Bedrock embedder (the only embedder that existed), so
-- existing rows get the space it writes: their stored embed_model (or the default model id), version 'bedrock-d12', 1024 dims.

ALTER TABLE app.evidence ADD COLUMN IF NOT EXISTS embed_version text CHECK (embed_version IS NULL OR length(embed_version) BETWEEN 1 AND 100);
ALTER TABLE app.evidence ADD COLUMN IF NOT EXISTS embed_dims integer CHECK (embed_dims IS NULL OR embed_dims IN (1024, 768));
ALTER TABLE app.evidence ADD COLUMN IF NOT EXISTS embedding_768 vector(768);

UPDATE app.evidence
   SET embed_model = COALESCE(NULLIF(trim(embed_model), ''), 'cohere.embed-v4:0'), embed_version = 'bedrock-d12', embed_dims = 1024
 WHERE embedding IS NOT NULL AND embed_dims IS NULL;

CREATE INDEX IF NOT EXISTS evidence_embedding_768_hnsw ON app.evidence USING hnsw (embedding_768 vector_cosine_ops);
-- The pending index now means "no vector in either column".
DROP INDEX IF EXISTS app.evidence_pending_idx;
CREATE INDEX IF NOT EXISTS evidence_pending_any_idx ON app.evidence (created_at) WHERE embedding IS NULL AND embedding_768 IS NULL;

-- At most one vector; the vector sits in the column of its size; a stored vector always has its full space.
ALTER TABLE app.evidence DROP CONSTRAINT IF EXISTS evidence_embed_space_check;
ALTER TABLE app.evidence ADD CONSTRAINT evidence_embed_space_check CHECK (
  (embedding IS NULL AND embedding_768 IS NULL)
  OR (embedding IS NOT NULL AND embedding_768 IS NULL AND embed_dims = 1024 AND embed_model IS NOT NULL AND embed_version IS NOT NULL)
  OR (embedding_768 IS NOT NULL AND embedding IS NULL AND embed_dims = 768 AND embed_model IS NOT NULL AND embed_version IS NOT NULL)
);

-- Monitor themes: a theme lives in one space, and only rows of that space are ever matched to it.
ALTER TABLE app.monitor_themes ADD COLUMN IF NOT EXISTS embed_model text CHECK (embed_model IS NULL OR length(embed_model) BETWEEN 1 AND 200);
ALTER TABLE app.monitor_themes ADD COLUMN IF NOT EXISTS embed_version text CHECK (embed_version IS NULL OR length(embed_version) BETWEEN 1 AND 100);
ALTER TABLE app.monitor_themes ADD COLUMN IF NOT EXISTS embed_dims integer CHECK (embed_dims IS NULL OR embed_dims IN (1024, 768));
ALTER TABLE app.monitor_themes ADD COLUMN IF NOT EXISTS centroid_768 vector(768);
ALTER TABLE app.monitor_themes ALTER COLUMN centroid DROP NOT NULL;

-- Backfill: an existing centre is 1024 wide, so it came from the Bedrock embedder. The model id is the one its members were stored with.
UPDATE app.monitor_themes t
   SET embed_model = COALESCE((
         SELECT e.embed_model FROM app.monitor_theme_members m
           JOIN app.evidence e ON e.project_id = m.project_id AND e.id = m.evidence_id
          WHERE m.project_id = t.project_id AND m.theme_id = t.id AND e.embed_dims = 1024
          GROUP BY e.embed_model ORDER BY count(*) DESC, e.embed_model LIMIT 1
       ), 'cohere.embed-v4:0'),
       embed_version = 'bedrock-d12', embed_dims = 1024
 WHERE t.centroid IS NOT NULL AND t.embed_dims IS NULL;

ALTER TABLE app.monitor_themes DROP CONSTRAINT IF EXISTS monitor_themes_embed_space_check;
ALTER TABLE app.monitor_themes ADD CONSTRAINT monitor_themes_embed_space_check CHECK (
  embed_model IS NOT NULL AND embed_version IS NOT NULL AND (
    (centroid IS NOT NULL AND centroid_768 IS NULL AND embed_dims = 1024)
    OR (centroid_768 IS NOT NULL AND centroid IS NULL AND embed_dims = 768)
  )
);
CREATE INDEX IF NOT EXISTS monitor_themes_space_idx ON app.monitor_themes (project_id, status, embed_model, embed_version, embed_dims);
