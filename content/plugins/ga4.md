---
title: Connect Google Analytics 4
summary: How the operator connects Google Analytics 4 to Wisentry, checks it, and turns it off.
date: 2026-11-18
---

## What Wisentry reads

Wisentry uses the read-only Analytics scope, so it cannot change the property. One pull reads sessions per day, by landing page and session source, only for visits that come from a known list of AI assistants (matched by referrer host or utm value). It covers the last 7 completed days and pulls them again on each run.

The counts are a floor: apps often strip the referrer, and GA4 can hide small numbers or group rows. Wisentry keeps those two cases as flags next to the counts.

Run `npm run ga4:pull` in `agents/` to pull. There is no schedule yet.

## What you set

Set two environment variables for the agents server. Give them names only here, never values:

- `GA4_KEY_FILE`: the path to a Google service account key file (JSON). Use its own key, not the Search Console one.
- `GA4_PROPERTY_ID`: the numeric id of your GA4 property.

Keep the key file outside the repo and never commit it. Under docker compose, the agents service reads `agents/.env` (gitignored). [PLACEHOLDER: how the key file reaches the agents container under docker compose; compose mounts no key folder today]

## In the Google consoles

1. In Google Cloud, create a service account for Wisentry and create a JSON key for it. Save the key file outside the repo.
2. In Google Analytics, give the service account's email read access to the property, and note the property's numeric id.
3. [PLACEHOLDER: exact Google Cloud and Analytics menu steps, the role to grant, and whether the Google Analytics Data API must be turned on, to check against Google's current docs]

## Check the status

Open Studio > Plugins. The Google Analytics 4 row says **Configured** when `GA4_KEY_FILE` points to a readable service account key file and `GA4_PROPERTY_ID` is a number. Otherwise it says **Not configured**. Restart the agents server after you change a variable.

Configured only means the file and the id are well formed. The first pull shows whether Google accepts them.

Studio shows live rows only when it runs in development (`DEPLOY_ENV` set to `development`). Otherwise the page shows labelled sample data.

## Disconnect

1. Clear `GA4_KEY_FILE` (leave it empty) and restart the agents server. The row then says Not configured and pulls stop with `not_configured`.
2. To cut access on Google's side too, remove the service account from the property and delete its key. [PLACEHOLDER: exact Google menu steps]

Data already pulled stays with the project and is deleted when the project is deleted.
