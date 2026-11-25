-- H19 abandon sweep: the last time a run showed progress. Set by the run store on start (= started_at), on resume and on every step write.
-- The sweep (src/harness/abandon.ts) marks a `running` row `abandoned` once coalesce(heartbeat_at, started_at) is older than the threshold,
-- so a run resumed after days suspended is not swept at once. Additive and nullable: rows from before this file fall back to started_at.
-- A time only, no text. Idempotent; applied by `npm run db:migrate` (scripts/migrate.ts), never drizzle-kit. 0036 stays kept for H1 to H3.
ALTER TABLE app.runs ADD COLUMN IF NOT EXISTS heartbeat_at timestamptz NULL;
