-- Step J-e: an alert from the monitor is a new kind of inbox item. The gate column only accepts the known gates, so it is widened here.
ALTER TABLE app.inbox_items DROP CONSTRAINT IF EXISTS inbox_items_gate_check;
ALTER TABLE app.inbox_items ADD CONSTRAINT inbox_items_gate_check CHECK (gate IN ('quote','monthly_cap','brief_change','alert'));
