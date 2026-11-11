-- Brick 6 review fixes, kept as a new file because 0007 is already applied in dev. Idempotent.
-- Newest-first evidence reads (insight tools) sort by published_at DESC NULLS LAST, id: the index matches that order.
CREATE INDEX IF NOT EXISTS evidence_project_published_desc_idx ON app.evidence (project_id, published_at DESC NULLS LAST, id);
CREATE INDEX IF NOT EXISTS evidence_project_language_kind_idx ON app.evidence (project_id, language, kind);
-- Foreign-key side indexes, so deleting a claim or a theme does not scan every insight.
CREATE INDEX IF NOT EXISTS insights_claim_idx ON app.insights (project_id, claim_id);
CREATE INDEX IF NOT EXISTS insights_theme_idx ON app.insights (project_id, theme_id);
-- A theme holds an array of evidence ids whose length is its size.
ALTER TABLE app.insight_themes DROP CONSTRAINT IF EXISTS insight_themes_evidence_ids_array;
ALTER TABLE app.insight_themes ADD CONSTRAINT insight_themes_evidence_ids_array CHECK (jsonb_typeof(evidence_ids) = 'array');
-- Signals are read oldest first per project.
CREATE INDEX IF NOT EXISTS listener_signals_created_idx ON app.listener_signals (project_id, created_at, post_id);
