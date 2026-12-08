-- C6 of ADR #179: each eval result row records the class pack it ran under, as `<class>@<version>` (the same format and check as
-- app.runs.pack_ref in 0041), so a b2b run is never compared with a b2c run. Every row before C6 came from b2c v1 runs, so old rows are
-- set to 'b2c@1' silently: no event, no log, nothing for a founder to see. The upsert key gains pack_ref. No project_id, so this table
-- stays out of privacy/tables.ts. Numbered 0043: 0040 is kept for D3 sign-in. Idempotent; applied by `npm run db:migrate`
-- (scripts/migrate.ts), never drizzle-kit.
ALTER TABLE app.eval_results ADD COLUMN IF NOT EXISTS pack_ref text NULL CHECK (pack_ref ~ '^(b2c|b2b|b2b2c)@[1-9][0-9]{0,5}$');

UPDATE app.eval_results SET pack_ref = 'b2c@1' WHERE pack_ref IS NULL;

ALTER TABLE app.eval_results ALTER COLUMN pack_ref SET NOT NULL;

-- The new key the import upserts on; the old one goes after it, so the table always has one.
CREATE UNIQUE INDEX IF NOT EXISTS eval_results_eval_metric_pack_at_key ON app.eval_results (eval_id, metric, pack_ref, at);
DROP INDEX IF EXISTS app.eval_results_eval_metric_at_key;
