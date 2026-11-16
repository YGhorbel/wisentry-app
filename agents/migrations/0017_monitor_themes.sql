-- Step J-a: theme identity across runs (the monitor). Idempotent; applied by `npm run db:migrate` (agents/scripts/migrate.ts, ledgered).
-- A monitor theme is a stable group of evidence that outlives one insight run (insight_themes are run-local and keep their own ids).
-- No text is stored here: a theme holds a centre vector and evidence ids; the label is a short name made by the existing theme labeller.
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.monitor_themes (
  id          text        PRIMARY KEY CHECK (id ~ '^mth_[a-z0-9]{20}$'),
  project_id  text        NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  label       text        CHECK (label IS NULL OR length(label) <= 60),
  centroid    vector(1024) NOT NULL,
  size        integer     NOT NULL CHECK (size >= 1),
  first_day   date        NOT NULL,
  last_day    date        NOT NULL,
  status      text        NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  seeded_from text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (last_day >= first_day),
  UNIQUE (project_id, id)
);
CREATE INDEX IF NOT EXISTS monitor_themes_status_idx ON app.monitor_themes (project_id, status);

-- One evidence row belongs to one theme (the primary key), so a re-run never counts an item twice.
CREATE TABLE IF NOT EXISTS app.monitor_theme_members (
  project_id  text NOT NULL,
  theme_id    text NOT NULL,
  evidence_id text NOT NULL,
  day         date NOT NULL,
  source_key  text NOT NULL CHECK (length(source_key) BETWEEN 1 AND 200),
  sim         real NOT NULL,
  PRIMARY KEY (project_id, evidence_id),
  FOREIGN KEY (project_id, theme_id) REFERENCES app.monitor_themes (project_id, id),
  FOREIGN KEY (project_id, evidence_id) REFERENCES app.evidence (project_id, id)
);
CREATE INDEX IF NOT EXISTS monitor_theme_members_theme_idx ON app.monitor_theme_members (project_id, theme_id, day);
