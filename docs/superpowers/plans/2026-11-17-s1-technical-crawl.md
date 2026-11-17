# S1 SEO, technical crawl (plan, 2026-11-17)

Branch `feat/s1-seo-crawl` from `origin/main`. Crawl part only: Search Console and Bing are not in scope. No model calls, no spend.

## Behaviour
- `crawlSite(startUrl, deps)` reads robots.txt and sitemap.xml (one level of sitemap index), then crawls same-origin pages breadth-first with a page cap and a throttle.
- Every request goes through `fetchPage` (`agents/src/brief/fetch.ts`): SSRF guard, vetted IP, robots.txt obeyed, size and time caps. One additive change: the ok result carries `chain`, the redirect hops.
- Per page: status, redirect chain, title, meta description, canonical, h1 count, noindex, internal links. After the crawl: broken internal links, duplicate titles and descriptions, length checks, sitemap missing.
- Result is a typed `SiteCrawl` (pages and issues, counts) in `agents/src/seo/types.ts`, for the dashboard to read later. No UI.
- Storage: migration `0022_seo_crawl.sql` (`crawl_runs`, `crawl_pages`, `crawl_issues`, all with `project_id`, listed in `privacy/tables.ts`), a `CrawlStore` with an in-memory and a pg implementation.
- Logs carry counts and error classes only; never URLs, page text or emails.

## Tests (first, fake transport and fixture HTML, no network)
1. `seo-parse-page`: title, description, canonical, h1, noindex, links.
2. `seo-sitemap`: robots Sitemap lines, urlset, sitemapindex.
3. `seo-crawl`: BFS order, page cap, throttle calls, robots disallow, off-origin links ignored, redirect chain, broken link, duplicates, private IP blocked.
4. `seo-store`: in-memory store round trip and project scoping; `privacy-tables` test covers the migration.
