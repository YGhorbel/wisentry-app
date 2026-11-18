-- A14: AI assistant referral visits per landing page per day, from the GA4 Data API. Daily counts only: no user, session or source host.
-- A refresh replaces the pulled window, so late-arriving GA4 data corrects earlier counts.
CREATE TABLE IF NOT EXISTS app.ai_referral_daily (
  project_id text    NOT NULL,
  day        date    NOT NULL,
  path       text    NOT NULL CHECK (length(path) <= 2000),
  vendor     text    NOT NULL CHECK (length(vendor) <= 100),
  assistant  text    NOT NULL CHECK (length(assistant) <= 100),
  visits     integer NOT NULL CHECK (visits >= 0),
  PRIMARY KEY (project_id, day, path, vendor, assistant)
);
