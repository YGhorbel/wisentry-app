-- #205 (A5, 2026-11-19): the founder allows live evals on free models for the alpha. Each eval result row records whether a free model
-- produced it, and a free row carries the exact label "free model, not comparable to Bedrock", checked here so no writer can drop it.
-- Every row before this came from Bedrock or fixtures, so old rows get free_model false and no label. No project_id, so this table stays
-- out of privacy/tables.ts. Idempotent; applied by `npm run db:migrate` (scripts/migrate.ts), never drizzle-kit.
ALTER TABLE app.eval_results ADD COLUMN IF NOT EXISTS free_model boolean NOT NULL DEFAULT false;

ALTER TABLE app.eval_results ADD COLUMN IF NOT EXISTS label text NULL;

ALTER TABLE app.eval_results DROP CONSTRAINT IF EXISTS eval_results_free_label_check;

ALTER TABLE app.eval_results ADD CONSTRAINT eval_results_free_label_check
  CHECK ((free_model AND label = 'free model, not comparable to Bedrock') OR (NOT free_model AND label IS NULL));
