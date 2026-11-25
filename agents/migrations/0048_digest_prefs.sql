-- A8 (founder decision on #205 Q1, 2026-11): the digest email. One row per project once its owner opts out of the digest.
-- Idempotent; applied by `npm run db:migrate` (scripts/migrate.ts), never drizzle-kit. Ids and times only: no email, no text.
-- The address is never stored here: the digest goes only to the verified account email in app.users.
CREATE TABLE IF NOT EXISTS app.digest_prefs (
  project_id    text PRIMARY KEY CHECK (length(project_id) BETWEEN 1 AND 200),
  opted_out_at  timestamptz NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
