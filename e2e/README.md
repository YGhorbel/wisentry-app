# e2e: the alpha path

This is a Playwright script that walks the alpha path one step at a time, in order:

1. Sign in with a magic link from Mailpit.
2. Send one prompt.
3. Confirm the proposed class.
4. Check that the live `/dashboard` shows no SAMPLE label.
5. Check that Studio answers with evidence.
6. Approve and Decline in the Inbox.
7. Check that a digest email arrives.

It runs only on this machine, against `docker compose up`, and it refuses any URL that is not localhost. It is expected to stay red until the alpha bricks have landed, and when a step fails, the steps after it are skipped. Step 7 is marked `test.fixme` because no digest sender exists yet (see `docs/agents-system/04-build-order.md:192`). Steps 4b, 5b and 6b (widget rows, an evidence quote, two Inbox items to Approve and Decline) are marked `test.fixme` because they need run data and no UI starts a run yet: they wait for a Run now control (founder msg 604). It is not part of CI or of the root `npm test`.

## Run

```bash
docker compose up                 # from the repo root: db, agents, web, mailpit
cd e2e && npm i && npx playwright install chromium && npx playwright test
```

`npx playwright test --project=unit` checks only the helpers (URL and email guards, Mailpit parsing). It needs no stack and no browser.

## Studio hydration check

`npx playwright test --project=studio` opens `/studio/runs` on a production build (compose, or `next build` then `next start`) at localhost and at `http://0.0.0.0:<port>`, and checks that the page leaves `aria-busy`, that no `/_next` asset fails and that plain http gets no `upgrade-insecure-requests`. It needs the fixed dev session (no `AUTH_SESSION_SECRET` on web). Set `E2E_BROWSER_CHANNEL=chrome` to use the installed Google Chrome instead of the Playwright Chromium.

## Env vars

| Name | Default | Notes |
| --- | --- | --- |
| `E2E_BASE_URL` | `http://localhost:3000` | Must be a localhost URL and must match `AUTH_SITE_URL` on web, because the sign-in link is checked against it. |
| `E2E_MAILPIT_URL` | `http://localhost:8025` | The Mailpit HTTP API. Must be a localhost URL. Read only: the script never deletes mail. |
| `E2E_BROWSER_CHANNEL` | unset | `chrome` uses the installed Google Chrome. |
| `E2E_EMAIL` | `founder-<run>@example.test` | Must be on a `.test` domain. By default each run signs in as a new founder. |

The stack itself needs:

- `AUTH_SESSION_SECRET` (32 or more characters) on web, so that sign-in is on.
- `DASHBOARD_SOURCE=live`, which compose already sets.
- The agents model keys listed in `.env.example`, so the Guide and Studio can answer.
