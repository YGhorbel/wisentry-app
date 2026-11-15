-- V3-d: an answer-engine answer (with the sources it cited) can be a ledger source, so opportunity claims can cite it and the Verifier can check them.
-- Widens the allowed source types by one value. Idempotent.
ALTER TABLE app.ledger_sources DROP CONSTRAINT IF EXISTS ledger_sources_source_type_check;
ALTER TABLE app.ledger_sources ADD CONSTRAINT ledger_sources_source_type_check CHECK (source_type IN ('page','post','linkup','fixture','answer'));
