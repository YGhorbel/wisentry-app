-- Per-project site and Search Console property. site_url: NULL means "use the latest Brief url". gsc_property: NULL means the server default; only a property the service account can see is ever written (checked in code). Idempotent.
ALTER TABLE app.projects
  ADD COLUMN IF NOT EXISTS site_url text CHECK (site_url IS NULL OR length(site_url) BETWEEN 1 AND 2000),
  ADD COLUMN IF NOT EXISTS gsc_property text CHECK (gsc_property IS NULL OR length(gsc_property) BETWEEN 1 AND 300);
