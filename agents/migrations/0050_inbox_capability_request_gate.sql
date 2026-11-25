-- Founder chat step 7: "Ask the team to add this" opens a capability_request item (ids and enums only, Q3). Modelled on 0036. Idempotent;
-- applied by `npm run db:migrate` (scripts/migrate.ts), never drizzle-kit. The app.decision_log view copies gate through and needs no change.
ALTER TABLE app.inbox_items DROP CONSTRAINT IF EXISTS inbox_items_gate_check;
ALTER TABLE app.inbox_items ADD CONSTRAINT inbox_items_gate_check
  CHECK (gate IN ('quote','monthly_cap','brief_change','alert','day_cap','capability_request'));
