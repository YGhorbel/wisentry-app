# S1 Search Console connector

Branch `feat/s1-gsc`, on top of `feat/s1-seo-crawl`. Property: `sc-domain:wisentry.us`, a service account added to Search Console as a Restricted user. The key file stays on the founder's PC.

## Scope

- Service-account auth in `agents/src/seo/gsc/auth.ts`: RS256 JWT built with Node `crypto`, scope `webmasters.readonly`, exchanged at the token URI. No new dependency (no `googleapis`, no `google-auth-library`).
- `client.ts`: Search Analytics query (by `query` or `page`, date range, `rowLimit`, paging with `startRow`, `maxRows` cap), Sitemaps list, URL Inspection. Responses parsed with zod.
- `pull.ts`: `pullGsc` pulls queries, pages and sitemaps for the last 28 days (range ends two days back because of Search Console lag) and inspects only URLs the caller names (quota). It never throws; it returns `not_configured`, `error` or `ok`.
- `store.ts`, `store-pg.ts`: `GscStore` in memory and Postgres. Migration `0023_gsc.sql`: `gsc_pulls`, `gsc_rows`, `gsc_sitemaps`, `gsc_inspections`, all in `privacy/tables.ts`.
- `scripts/gsc-pull.ts` (`npm run gsc:pull`): the founder's manual run. Not run in CI or by the agent.

## Rules kept

- Credentials: env var `GSC_KEY_FILE` holds the key file path (name only in `.env.example`). Missing or bad file means "not configured", never a crash.
- Errors carry the HTTP status only. No token, key, path or response body in a message or log.
- Tests use a fake transport; no network.

## Not in this brick

Bing Webmaster, a route or schedule that runs the pull, the dashboard SEO view, the cross-channel SEO vs AI-visibility view, per-user OAuth (this is one service account for our own site). The pg store is untested against a real database.
