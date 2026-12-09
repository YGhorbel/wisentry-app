-- #192 Q5 (founder decision 2026-11-19, follow-up of #205): Linkup day caps on the UTC day, next to the shared day caps of 0036.
-- Idempotent; applied by `npm run db:migrate` (scripts/migrate.ts), never drizzle-kit. Ids, labels and numbers only, no text.
-- spend_events.vendor tags a paid call to Linkup, so its dollars count toward LINKUP_MAX_USD_DAY_PROJECT and LINKUP_MAX_USD_DAY_TOTAL.
-- NULL for every other spend and for older rows (a Linkup call before 0047 counts only toward the shared caps).
ALTER TABLE app.spend_events ADD COLUMN IF NOT EXISTS vendor text NULL CHECK (vendor IN ('linkup'));
-- spend_holds.linkup_usd is the Linkup room a live hold took (at most its usd), so two runs cannot both take the last Linkup dollars.
ALTER TABLE app.spend_holds ADD COLUMN IF NOT EXISTS linkup_usd numeric(12,6) NOT NULL DEFAULT 0 CHECK (linkup_usd >= 0);
