-- C5 of ADR #179: after an approved class change the Brief needs a re-run. This is only a flag. It stores the Brief version the project
-- was on when the class changed, a number only and no text. The Brief needs a re-run while no newer version exists, so a new Brief clears
-- the flag without a write. ProjectStore.setClass sets it in the same statement as the class (src/projects/store.ts). The column lives on
-- app.projects, so project delete covers it. Idempotent; applied by `npm run db:migrate` (scripts/migrate.ts), never drizzle-kit.
ALTER TABLE app.projects ADD COLUMN IF NOT EXISTS brief_rerun_from integer NULL CHECK (brief_rerun_from >= 0);
