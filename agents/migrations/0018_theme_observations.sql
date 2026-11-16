-- Step J-b: one row per theme and day, counted from the theme's members. A cache for trend rules and the dashboard; rebuilt from the members, so it can be dropped and rebuilt.
-- Numbers only: items, distinct sources, and items per source (source keys are hosts or communities, never people).
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.theme_observations (
  project_id    text    NOT NULL,
  theme_id      text    NOT NULL,
  day           date    NOT NULL,
  items         integer NOT NULL CHECK (items >= 1),
  sources       integer NOT NULL CHECK (sources >= 1),
  source_counts jsonb   NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (project_id, theme_id, day),
  FOREIGN KEY (project_id, theme_id) REFERENCES app.monitor_themes (project_id, id)
);
CREATE INDEX IF NOT EXISTS theme_observations_day_idx ON app.theme_observations (project_id, day);
