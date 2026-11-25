---
title: Connect Linkup
summary: How the operator connects Linkup to Wisentry, checks it, and turns it off.
date: 2026-11-18
---

## What Wisentry reads

Linkup is a web source for the Listener. Wisentry sends it searches for forum, community, review and news posts, and reads back each result's title, link and text. It can also fetch a page and read it back as text.

Every search and page fetch is a paid call. Wisentry checks the run's budget before each call and sends nothing once the budget says no.

## What you set

Set these environment variables for the agents server. Give them names only here, never values:

- `LINKUP_API_KEY`: your Linkup API key.
- `LISTENER_SOURCES`: must list `linkup`, or the Linkup source stays off even with a key.
- `LISTENER_MAX_USD` (optional): the most one Listener run may spend, in US dollars (default 0.50).

Never commit the key. Under docker compose, set these three in the repo's root `.env` (gitignored): compose passes them to the agents service, and they win over `agents/.env`.

## In Linkup

1. Sign in to Linkup and create an API key.
2. [PLACEHOLDER: exact Linkup dashboard steps, to check against Linkup's current docs]

## Check the status

Open Studio > Plugins. The Linkup row says **Configured** when `LINKUP_API_KEY` is set, and **Not configured** otherwise. Restart the agents server after you change a variable.

The row does not check `LISTENER_SOURCES`: the source runs only when that variable lists `linkup`. Configured only means a key is set. The first run shows whether Linkup accepts it.

Studio shows live rows only when it runs in development (`DEPLOY_ENV` set to `development`). Otherwise the page shows labelled sample data.

## Disconnect

1. Clear `LINKUP_API_KEY` (leave it empty) and restart the agents server. The row then says Not configured and the Linkup source is off. Removing `linkup` from `LISTENER_SOURCES` also stops it, but the row keeps saying Configured.
2. To cut access on Linkup's side too, revoke the key in Linkup. [PLACEHOLDER: exact Linkup dashboard steps]

Posts already collected stay with the project and are deleted when the project is deleted.
