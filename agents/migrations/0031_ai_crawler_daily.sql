-- A14: AI crawler hits per page per day, from an uploaded access log. Daily counts only: no IP, user agent or raw line.
-- An upload replaces the counts for every day it covers.
CREATE TABLE IF NOT EXISTS app.ai_crawler_daily (
  project_id text    NOT NULL,
  day        date    NOT NULL,
  path       text    NOT NULL CHECK (length(path) <= 2000),
  vendor     text    NOT NULL CHECK (length(vendor) <= 100),
  bot        text    NOT NULL CHECK (length(bot) <= 100),
  purpose    text    NOT NULL CHECK (purpose IN ('training','search','user-fetch','other')),
  claimed    integer NOT NULL CHECK (claimed >= 0),
  verified   integer NOT NULL CHECK (verified >= 0),
  PRIMARY KEY (project_id, day, path, vendor, bot)
);
