---
title: Connect Bing Webmaster Tools
summary: How the operator connects Bing Webmaster Tools to Wisentry, checks it, and turns it off.
date: 2026-11-18
---

## What Wisentry reads

Wisentry only reads from the Bing Webmaster API. One pull reads, for your site:

- search queries and pages, with clicks, impressions and average position
- the list of sitemaps and feeds
- inbound link counts per page (at most 10 result pages per pull)

`npm run bing:pull` in `agents/` pulls the last 28 days by default. A daily schedule exists but stays off unless `SEO_SCHEDULES_ENABLED` is turned on. It uses the project's stored site, or the site from its brief.

## What you set

Set one environment variable for the agents server. Give it a name only here, never a value:

- `BING_WEBMASTER_KEY`: your Bing Webmaster Tools API key.

Never commit the key. Under docker compose, the agents service reads `agents/.env` (gitignored). The key travels in the request URL, so Wisentry never logs it and reports only status codes.

## In Bing Webmaster Tools

1. Sign in to Bing Webmaster Tools with an account that can see your site.
2. Create an API key. Microsoft's guide: https://learn.microsoft.com/en-us/bingwebmaster/getting-access
3. [PLACEHOLDER: exact Bing Webmaster Tools menu steps, to check against Microsoft's current docs]

## Check the status

Open Studio > Plugins. The Bing Webmaster Tools row says **Configured** when `BING_WEBMASTER_KEY` is set, and **Not configured** otherwise. Restart the agents server after you change the variable.

Configured only means a key is set. The first pull shows whether Bing accepts it.

Studio shows live rows only when it runs in development (`DEPLOY_ENV` set to `development`). Otherwise the page shows labelled sample data.

## Disconnect

1. Clear `BING_WEBMASTER_KEY` (leave it empty) and restart the agents server. The row then says Not configured and pulls stop with `not_configured`.
2. To cut access on Bing's side too, revoke or replace the key in Bing Webmaster Tools. [PLACEHOLDER: exact Bing menu steps]

Data already pulled stays with the project and is deleted when the project is deleted.
