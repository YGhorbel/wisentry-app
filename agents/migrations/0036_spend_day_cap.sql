-- H20 (ADR #158 D3): per-day spend caps on the UTC day, next to the monthly caps of 0012. Numbers and dates only, no text.
-- Idempotent; applied by `npm run db:migrate` (scripts/migrate.ts), never drizzle-kit.
-- max_usd_month becomes nullable: a row may hold only a day setting (NULL means the default monthly cap applies).
-- max_usd_day overrides SPEND_MAX_USD_DAY_PROJECT for one project (NULL: the default). day_raise_usd is the extra room granted from the
-- inbox ("raise limit"); it counts only on day_raise_on, so it is gone at 00:00 UTC the next day.
ALTER TABLE app.project_limits ALTER COLUMN max_usd_month DROP NOT NULL;
ALTER TABLE app.project_limits ADD COLUMN IF NOT EXISTS max_usd_day numeric(10,2) NULL CHECK (max_usd_day >= 0);
ALTER TABLE app.project_limits ADD COLUMN IF NOT EXISTS day_raise_usd numeric(10,2) NOT NULL DEFAULT 0 CHECK (day_raise_usd >= 0);
ALTER TABLE app.project_limits ADD COLUMN IF NOT EXISTS day_raise_on date NULL;

-- A refusal at a day cap opens a day_cap inbox item, so the gate column is widened (the 0020 pattern).
ALTER TABLE app.inbox_items DROP CONSTRAINT IF EXISTS inbox_items_gate_check;
ALTER TABLE app.inbox_items ADD CONSTRAINT inbox_items_gate_check CHECK (gate IN ('quote','monthly_cap','brief_change','alert','day_cap'));
