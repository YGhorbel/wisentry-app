-- A10: review-site pages and news articles get their own ledger source types, so the monitor can theme them without theming a company's own site (those stay 'page').
-- Widens the allowed source types by two values. Idempotent.
ALTER TABLE app.ledger_sources DROP CONSTRAINT IF EXISTS ledger_sources_source_type_check;
ALTER TABLE app.ledger_sources ADD CONSTRAINT ledger_sources_source_type_check CHECK (source_type IN ('page','post','linkup','fixture','answer','review','news'));
