-- Q3 (#265): the team's outcome on a capability_request, set by Wisentry only: one enum, never text. `seen` keeps the item open,
-- `not_planned` closes it as cancelled and `added` as approved. Other gates never carry an outcome. Idempotent; applied by
-- `npm run db:migrate` (scripts/migrate.ts), never drizzle-kit. app.decision_log lists columns by name and needs no change.
ALTER TABLE app.inbox_items ADD COLUMN IF NOT EXISTS outcome text;
ALTER TABLE app.inbox_items ADD COLUMN IF NOT EXISTS outcome_at timestamptz;
ALTER TABLE app.inbox_items DROP CONSTRAINT IF EXISTS inbox_items_outcome_check;
ALTER TABLE app.inbox_items ADD CONSTRAINT inbox_items_outcome_check
  CHECK (outcome IS NULL OR (gate = 'capability_request' AND outcome IN ('seen','not_planned','added')));
