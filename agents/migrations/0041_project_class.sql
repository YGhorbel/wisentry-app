-- C2 of ADR #179 (D1): the business class on each project, a log of every class set, and the pack each run ran under. Ids, enums, a version
-- and times only, no free text. One project has one class (a single column, no list); NULL means not confirmed yet, which C3 fails closed on.
-- Existing projects are set to b2c silently (founder answer Q13): b2c v1 is today's behaviour, so for them nothing changes. Each one gets a
-- 'backfill' event. Code sets the class only through ProjectStore.setClass (src/projects/store.ts), which writes one event per set.
-- project_class_events is in agents/src/privacy/tables.ts, so project delete and export cover it. Idempotent; applied by `npm run db:migrate`
-- (scripts/migrate.ts), never drizzle-kit.
ALTER TABLE app.projects ADD COLUMN IF NOT EXISTS business_class text NULL CHECK (business_class IN ('b2c','b2b','b2b2c'));

CREATE TABLE IF NOT EXISTS app.project_class_events (
  id            bigserial PRIMARY KEY,
  project_id    text NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  from_class    text NULL CHECK (from_class IN ('b2c','b2b','b2b2c')),
  to_class      text NOT NULL CHECK (to_class IN ('b2c','b2b','b2b2c')),
  source        text NOT NULL CHECK (source IN ('backfill','founder_confirmed','founder_changed')),
  pack_version  integer NOT NULL CHECK (pack_version >= 1),
  at            timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS project_class_events_project_idx ON app.project_class_events (project_id, at);

-- The backfill: only rows still NULL, so a second run touches nothing it already set.
WITH filled AS (
  UPDATE app.projects SET business_class = 'b2c' WHERE business_class IS NULL RETURNING id
)
INSERT INTO app.project_class_events (project_id, from_class, to_class, source, pack_version, at)
  SELECT id, NULL, 'b2c', 'backfill', 1, now() FROM filled;

-- The class and pack version a run started under, for example b2b@1 (src/registry/classes packRef). Open runs keep theirs when the class
-- changes. Nullable: rows from before this file, and runs C3 has not wired yet, hold NULL.
ALTER TABLE app.runs ADD COLUMN IF NOT EXISTS pack_ref text NULL CHECK (pack_ref ~ '^(b2c|b2b|b2b2c)@[1-9][0-9]{0,5}$');
