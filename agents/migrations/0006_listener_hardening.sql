-- Brick 5 review fixes (database review, silent-failure review). Additive and idempotent.
-- attempt: fences a finished result to the attempt that holds the run (a lease takeover bumps it).
ALTER TABLE app.listener_runs  ADD COLUMN IF NOT EXISTS attempt integer NOT NULL DEFAULT 1;
-- classify_attempts: a post whose classification keeps failing is skipped after 3 tries instead of blocking newer posts.
ALTER TABLE app.listener_posts ADD COLUMN IF NOT EXISTS classify_attempts integer NOT NULL DEFAULT 0;
-- Indexes for the queries the run actually issues, and for the foreign keys.
CREATE INDEX IF NOT EXISTS listener_jobs_run_idx          ON app.listener_jobs    (project_id, run_id);
CREATE INDEX IF NOT EXISTS listener_posts_queue_idx       ON app.listener_posts   (project_id, first_seen_at, id);
CREATE INDEX IF NOT EXISTS listener_posts_source_idx      ON app.listener_posts   (project_id, ledger_source_id);
CREATE INDEX IF NOT EXISTS listener_signals_evidence_idx  ON app.listener_signals (project_id, evidence_id);
