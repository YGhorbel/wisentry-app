-- Brick B10: inbound link counts per page of our own site, from Bing Webmaster GetLinkCounts.
-- Public aggregates only. A pull with no link data has no rows here: there is no placeholder or sample row.
CREATE TABLE IF NOT EXISTS app.bing_links (
  project_id text    NOT NULL,
  pull_id    text    NOT NULL,
  url        text    NOT NULL CHECK (length(url) <= 2000),
  link_count integer NOT NULL CHECK (link_count >= 0),
  PRIMARY KEY (pull_id, url),
  FOREIGN KEY (project_id, pull_id) REFERENCES app.bing_pulls (project_id, id) ON DELETE CASCADE
);
