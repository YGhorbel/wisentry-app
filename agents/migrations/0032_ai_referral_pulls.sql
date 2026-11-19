-- A14: when the GA4 referral window was last pulled for a project, so a second run the same UTC day is a no-op. One row per project; no counts here.
CREATE TABLE IF NOT EXISTS app.ai_referral_pulls (
  project_id text        PRIMARY KEY,
  pulled_at  timestamptz NOT NULL,
  start_date date        NOT NULL,
  end_date   date        NOT NULL
);
