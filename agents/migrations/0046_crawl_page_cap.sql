-- Q5 (2026-11-19): a per-project crawl page cap. NULL means no setting: the SEO crawl and the Listener keep their wired caps.
-- A set value can only lower those caps (src/crawl-cap.ts takes the lower of the two); 200 is the crawl's hard ceiling (MAX_PAGE_CAP).
-- A number only, no free text. Idempotent; applied by `npm run db:migrate`, never drizzle-kit.
ALTER TABLE app.vis_settings ADD COLUMN IF NOT EXISTS crawl_page_cap integer NULL CHECK (crawl_page_cap BETWEEN 1 AND 200);
