-- Brick 4 review fixes, kept as a new file because 0003 is already applied in dev.
-- claim_evidence keys include project_id; the evidence side of the link gets an index.
ALTER TABLE app.claim_evidence DROP CONSTRAINT IF EXISTS claim_evidence_pkey;
ALTER TABLE app.claim_evidence ADD PRIMARY KEY (project_id, claim_id, evidence_id);
CREATE INDEX IF NOT EXISTS claim_evidence_evidence_idx ON app.claim_evidence (project_id, evidence_id);
