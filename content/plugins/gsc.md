---
title: Connect Search Console
summary: How the operator connects Google Search Console to Wisentry, checks it, and turns it off.
date: 2026-11-18
---

## What Wisentry reads

Wisentry uses the read-only Search Console scope, so it cannot change the property. One pull reads:

- search queries and pages, each with clicks, impressions, click-through rate and average position, for the last 28 days (ending two days back, because Search Console data lags)
- the list of submitted sitemaps
- URL Inspection results, only for URLs you name

`npm run gsc:pull` in `agents/` reads the property you pass with `--site`. The server route reads one default property until each project can have its own.

## What you set

Set one environment variable for the agents server. Give it a name only here, never a value:

- `GSC_KEY_FILE`: the path to a Google service account key file (JSON).

Keep the key file outside the repo and never commit it. Under docker compose, the agents service reads `agents/.env` (gitignored). Compose mounts the folder `~/.config/wisentry` on your PC read-only into the agents container and points `GSC_KEY_FILE` at the key file in it, so save the key in that folder under the file name given in the comment in `compose.yaml`. With no file there, Search Console reports not configured.

## In the Google consoles

1. In Google Cloud, create a service account for Wisentry and create a JSON key for it. Save the key file outside the repo.
2. In Search Console, add the service account's email as a user of the property.
3. [PLACEHOLDER: exact Google Cloud and Search Console menu steps, the permission level to grant, and whether the Search Console API must be turned on, to check against Google's current docs]

## Check the status

Open Studio > Plugins. The Search Console row says **Configured** when `GSC_KEY_FILE` points to a readable service account key file, and **Not configured** otherwise. Restart the agents server after you change the variable.

Configured only means the file is there and well formed. To check that Google accepts the key, run `npm run gsc:status` in `agents/` with `GSC_KEY_FILE` set. It signs in on the read-only scope, runs one search query for the property (`--site`, default the wisentry.us domain property) and prints `connected` with a row count, `not_configured`, `property_not_accessible` (the service account is not a user of the property) or `error` (with a status code only). The first pull reports `ok`, `not_configured` or `error` the same way.

Studio shows live rows only when it runs in development (`DEPLOY_ENV` set to `development`). Otherwise the page shows labelled sample data.

## Disconnect

1. Clear `GSC_KEY_FILE` (leave it empty) and restart the agents server. The row then says Not configured and pulls stop with `not_configured`.
2. To cut access on Google's side too, remove the service account from the property and delete its key. [PLACEHOLDER: exact Google menu steps]

Data already pulled stays with the project and is deleted when the project is deleted.
