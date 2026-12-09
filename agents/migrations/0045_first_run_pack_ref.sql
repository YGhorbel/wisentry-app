-- A3 x C4: the class pack the first run started under, for example b2b@1 (src/registry/classes packRef), like app.runs.pack_ref (0041).
-- The founder confirms the class in onboarding before the Brief is finalized, so the first run reads it then. Nullable: rows from
-- before this file hold NULL. Ids and a version only, no free text. Idempotent; applied by `npm run db:migrate`, never drizzle-kit.
ALTER TABLE app.first_runs ADD COLUMN IF NOT EXISTS pack_ref text NULL CHECK (pack_ref ~ '^(b2c|b2b|b2b2c)@[1-9][0-9]{0,5}$');
