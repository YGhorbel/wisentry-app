-- AI crawler audit: robots.txt state per AI bot and the llms.txt result, per crawl run. Counts and flags only: no robots.txt or llms.txt text.
-- llms_state is NULL on runs saved before this audit existed.
ALTER TABLE app.crawl_runs ADD COLUMN IF NOT EXISTS robots_state text CHECK (robots_state IS NULL OR robots_state IN ('found','missing','error'));
ALTER TABLE app.crawl_runs ADD COLUMN IF NOT EXISTS llms_state    text CHECK (llms_state IS NULL OR llms_state IN ('present','missing','blocked','error'));
ALTER TABLE app.crawl_runs ADD COLUMN IF NOT EXISTS llms_bytes    integer CHECK (llms_bytes IS NULL OR llms_bytes >= 0);
ALTER TABLE app.crawl_runs ADD COLUMN IF NOT EXISTS llms_has_h1   boolean;

CREATE TABLE IF NOT EXISTS app.crawl_ai_access (
  project_id    text    NOT NULL,
  run_id        text    NOT NULL,
  bot           text    NOT NULL CHECK (length(bot) <= 100),
  vendor        text    NOT NULL CHECK (length(vendor) <= 100),
  purpose       text    NOT NULL CHECK (purpose IN ('training','search','user-fetch','other')),
  state         text    NOT NULL CHECK (state IN ('allowed','blocked','partial')),
  pages_blocked integer NOT NULL CHECK (pages_blocked >= 0),
  pages_checked integer NOT NULL CHECK (pages_checked >= 0),
  PRIMARY KEY (run_id, bot),
  FOREIGN KEY (project_id, run_id) REFERENCES app.crawl_runs (project_id, id) ON DELETE CASCADE
);
