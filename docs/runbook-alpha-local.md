# Local alpha runbook: the alpha path in docker compose

This runbook takes one founder through the Wisentry alpha on a local PC, in `docker compose`. Nothing here touches AWS, and nothing here calls Bedrock. Every step says where it runs:

- **PC terminal:** a shell in the repo root, unless the step says otherwise.
- **Browser:** a browser on the same PC.

The alpha path has seven steps (issue #203):

1. Sign in with a Mailpit magic link.
2. Enter one prompt about the business.
3. The Guide proposes a class, and the founder confirms it.
4. The board shows real data.
5. Studio gives evidence-backed views.
6. Inbox Approve and Decline work.
7. The digest arrives in Mailpit (A8, development trigger only).

Several alpha bricks are still open PRs, so some steps cannot pass yet on a given branch. Read "Known gaps" before you start, then run the stack from a branch that holds the bricks you want to check.

## Addresses

All ports are bound to `127.0.0.1` only (`compose.yaml`).

| Service | Address | What it is |
| --- | --- | --- |
| web | http://localhost:3000 | The Next app: `/signin`, `/onboarding`, `/dashboard`, `/studio`, `/studio/inbox` |
| agents | http://localhost:4111 | The Mastra server. `GET /health` answers `{"ok":true}` |
| mailpit | http://localhost:8025 | The Mailpit web UI and HTTP API. Every email the stack sends lands here; nothing leaves the PC |
| mailpit SMTP | `127.0.0.1:1025` | SMTP port. The web app uses the HTTP API instead |
| db | `127.0.0.1:5439` | Postgres 17 with pgvector, user and database `wisentry` |

## 1. Prerequisites (PC)

1. **PC:** Docker with Compose v2. `compose.yaml` uses the `required:` key on `env_file`, which needs a recent Compose. [PLACEHOLDER: minimum Compose version]
2. **PC:** Node 22. You need it only for the e2e test in section 6; the stack itself runs in containers.
3. **PC:** free-plan API keys for **Groq** and **OpenRouter**. In free mode the Guide's `cheap` and `mid` slots run on Groq, and the judge, Verifier and eval judge run on OpenRouter `:free` models (`agents/src/free-models.ts`). A Google AI Studio key is optional: Gemini is only ever the last link of the `strong` chain, and its free plan trains on prompts, so leave it out unless the founder accepts that. Do not add any paid key for this runbook; paid calls need a founder approval. The one exception is Linkup: the founder approved it for internal tests within the caps (see the `LINKUP_API_KEY` row in section 2).
4. **PC:** a clean working tree on the branch you want to test:
   ```bash
   git status --short
   git log --oneline -1
   ```

**Verify:** `docker compose version` prints a v2 version, and `node --version` prints `v22.x`.

## 2. Env variable names (PC)

Values live in two gitignored files that you fill in yourself. This runbook names the variables only; never paste a value into a doc, an issue or a chat. The names also appear in the example env files next to each one.

**Repo root env file.** Compose reads it to fill `${...}` in `compose.yaml`:

| Name | Needed | Rule |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | yes | Compose stops with "set POSTGRES_PASSWORD in .env" if it is missing |
| `MASTRA_INTERNAL_TOKEN` | yes | 24 characters or more (`agents/src/config.ts`). The same value goes to agents and to web |
| `AUTH_SESSION_SECRET` | yes, for the alpha | 32 characters or more (`src/server/auth/mode.ts`). Empty means sign-in is off and web uses the fixed dev session, so step 1 cannot run |
| `DEV_PROJECT_ID` | no | Leave empty. With sign-in on, each founder gets their own project |
| `AWS_PROFILE`, `AWS_REGION` | no | Bedrock only. Not used in free mode once #207 lands (see "Known gaps") |
| `LINKUP_API_KEY`, `LISTENER_SOURCES`, `LISTENER_MAX_USD` | no | Live Listener source. Off unless `LISTENER_SOURCES=linkup`. Linkup is paid. The founder approved live internal tests on 2026-11-19 with his own `LINKUP_API_KEY`, capped at $1/day per project and $10/day total (`LISTENER_MAX_USD` caps Listener spend), aiming to stay under the 4,000 free queries. It stays `internal_test_only`, and no customer private data may reach it |
| `FETCHER_TOKEN` | no | Only with `--profile render` (24 characters or more) |

Compose already sets these on **web**, so do not set them yourself: `DEPLOY_ENV=development`, `DASHBOARD_SOURCE=live`, `AGENTS_URL=http://agents:4111`, `AUTH_SITE_URL=http://localhost:3000` and `MAILPIT_URL=http://mailpit:8025`. `AUTH_MAIL_FROM` is optional; its default is `Wisentry <signin@wisentry.local>`.

**Agents env file** (`agents/` folder). Compose loads it into the agents container with `env_file`. Entries under `environment:` in `compose.yaml` win over it, even when empty, so put the names below in this file only. Compose already sets `DEPLOY_ENV=development` and `INSIGHTS_ENABLED=1` on **agents** (the inbox routes mount only with that switch, else web answers 502 on `/inbox`), so do not set them here:

| Name | Needed | Rule |
| --- | --- | --- |
| `MODEL_PROVIDER_MODE` | yes | `free`. The default is `bedrock`, and Bedrock is blocked |
| `GROQ_API_KEY` | yes | Free plan |
| `OPENROUTER_API_KEY` | yes | Free plan, `:free` models only |
| `GOOGLE_GENERATIVE_AI_API_KEY` or `GOOGLE_API_KEY` | no | Last link of `strong` only |
| `FREE_MODE_ALLOW_TRAINING_PROVIDERS` | see below | `true`, or set the four overrides below instead |
| `MODEL_STRONG`, `MODEL_JUDGE`, `MODEL_VERIFIER`, `MODEL_VIS_JUDGE` | see below | Free-allowlisted ids you choose, instead of the flag above |
| `MODEL_CHEAP`, `MODEL_MID`, `MODEL_EVAL_JUDGE`, `MODEL_INSIGHT` | no | Optional overrides |
| `SEO_SCHEDULES_ENABLED`, `REPORTS_ENABLED` | no | Feature switches; off unless set to `1` (`SEO_SCHEDULES_ENABLED` also takes `true`) |
| `VIS_RUN_TYPE` | no | Leave unset: engine runs use the dev stub. `internal_test` makes paid engine calls and needs a founder approval |
| `GSC_KEY_FILE` | no | Search Console key. Compose has no mount for it today (A4 is not built) |

**The training trade-off.** With only Groq and OpenRouter keys, four default chains (`strong`, `judge`, `verifier`, `visJudge`) run only on providers whose free terms allow training on prompts. Boot then stops (`assertNoSilentTraining` in `agents/src/free-models.ts`) unless you either set `FREE_MODE_ALLOW_TRAINING_PROVIDERS=true` or set the four `MODEL_*` overrides to models you accept. The judge reads the founder's turn text, so this is a founder decision (#203, open question 2).

**The daily cap.** OpenRouter `:free` allows about 50 requests a day for the whole account, shared by every `:free` model (comment in `agents/src/free-models.ts`). The judge runs on every page, so it reaches that cap first. Run the alpha path only a few times a day.

**Verify:** both files are gitignored. This prints one rule line per file and never opens the files:
```bash
git check-ignore -v .env agents/.env
```
`git status --short` must not list either file.

## 3. Start the stack and run migrations (PC terminal)

1. **PC terminal**, repo root. Build the images and start db, agents-migrate, agents, web and mailpit:
   ```bash
   docker compose up --build -d
   ```
   The first build takes a while. Without `-d`, the logs stay in the terminal; stop them with Ctrl+C.
2. **Migrations run on their own.** The `agents-migrate` service runs `agents/scripts/migrate.ts` once db is healthy, and agents starts only after it finishes. It prints `migrate: applied <file>` for each new file, then `migrate: done`. Each file runs once; a second run applies nothing. Do not use `drizzle-kit migrate`, and do not use the root `npm run db:migrate`: that one targets Aurora on AWS.
3. **PC terminal.** Check the migration log:
   ```bash
   docker compose logs agents-migrate
   ```
4. **PC terminal.** To run the migrations again, for example after pulling a branch with a new file in `agents/migrations/`:
   ```bash
   docker compose run --rm agents-migrate
   ```

**Verify:**
```bash
docker compose ps -a
curl -s http://localhost:4111/health
docker compose exec db psql -U wisentry -d wisentry -c "select count(*) from app.schema_migrations"
```
- `docker compose ps -a` shows db and agents `healthy`, web and mailpit `running`, and agents-migrate exited with code 0.
- `curl` prints `{"ok":true}`.
- The count equals the number of `.sql` files in `agents/migrations/` on your branch.

If agents keeps restarting, read `docker compose logs agents`. A free-mode error names the missing key or the training-provider rule from section 2.

## 4. Sign in with Mailpit (browser)

1. **Browser:** open http://localhost:8025. Mailpit opens with its inbox.
2. **Browser:** in a second tab, open http://localhost:3000/signin?next=/onboarding. The page shows the heading "Sign in". If it does not, `AUTH_SESSION_SECRET` is empty or too short: fix the root env file and run `docker compose up -d web` again.
3. **Browser:** type an email address and click "Email me a sign-in link". Use a `.test` address, for example `founder-1@example.test`. Mailpit catches all mail, so nothing is sent outside the PC. The page says "Check your email. If that address can sign in, a link is on its way. It works once, for 15 minutes."
4. **Browser, Mailpit tab:** open the new message "Your Wisentry sign-in link" and click the link.
5. **Browser:** the link opens `/signin/verify` with the heading "Finish signing in". Click "Sign in to Wisentry".

**Verify:** the browser lands on http://localhost:3000/onboarding. A link used twice, or after 15 minutes, does not sign you in; send a new one.

## 5. The alpha path (browser)

Each step says what the founder should see once the bricks it needs have landed. "Known gaps" lists what is missing today.

### Step 1. Sign in

Done in section 4. **Verify:** `/onboarding` opens with the heading "Tell us what you're building".

### Step 2. One prompt about the business

1. **Browser**, `/onboarding`: type one or two sentences about the business into "Your message" and click "Send".
2. If a consent step appears first, accept it (A1, #204). [PLACEHOLDER: consent step wording, from #204 once merged]
3. The Guide answers in the conversation. A free-model turn can take up to about two minutes (`GUIDE_MS` in `e2e/alpha/alpha-path.spec.ts`).

**Verify:** your text shows as your message, and a Guide reply follows. "The Guide could not answer. Try again." means the agents call failed: before A1 lands, this is the `consent_required` answer for every magic-link user. Read `docker compose logs agents`.

### Step 3. The Guide proposes a class, and the founder confirms it

1. **Browser:** answer the Guide's questions with a quick reply or a short sentence until it shows class chips. Each chip ends in "(B2C)", "(B2B)" or "(B2B2C)". The first chip is the Guide's guess.
2. **Browser:** click the chip that fits.

**Verify:** your choice shows as your message, and the class chips disappear. Changing the class later raises a `brief_change` item in the Inbox (used in step 6). This needs C4 (#196).

### Step 4. The board shows real data

1. **Browser:** open http://localhost:3000/dashboard.

**Verify:**
- The URL stays `/dashboard` (signed out, it redirects to `/signin`).
- The header shows "Live data", not "Sample data".
- At least one widget shows "Live, updated ...".
- No SAMPLE label is visible anywhere on the board.
- Widgets with no source yet show "Not live yet" (A2b, PR #209) instead of sample rows.

Most rows come from runs, not from onboarding. Schedules are daily and start only after consent, so a fresh project has little to show until the first-run hook (A3, PR #210) lands.

PR #213 (A6) adds Listener mentions and monitor alerts to the live board. Mentions need `LINKUP_API_KEY` in the agents environment (never print its value). Compose passes it to agents from the repo root env file, so set it there, not in the agents env file (section 2); Linkup is paid; the founder approved it for internal tests only (2026-11-19), within $1/day per project and $10/day total, and `LISTENER_MAX_USD` applies the cap. No customer private data may reach it. Alerts show "No data yet" until the monitor has run.

### Step 5. Studio gives evidence-backed views

1. **Browser:** open http://localhost:3000/studio. The heading reads "What do you want to know?".
2. **Browser:** type a question into "Your question" and click "Send". Example: "Which competitors do AI answers name next to us, and where does that come from?"

**Verify:** the answer, or the result panel its card opens, shows at least one quote chip (the quoted evidence), and nothing in the conversation is labelled sample. While `VIS_RUN_TYPE` is unset, engine answers come from the dev stub, so the evidence is stub data, not real engine answers.

### Step 6. Inbox Approve and Decline

1. **Browser:** open http://localhost:3000/studio/inbox. The heading reads "Inbox", and no row starts with "Sample data.".
2. **Browser:** on one open item, click "Approve". On another, click "Decline".

**Verify:** the first item's status changes to "Approved" and the second to "Declined", and no error alert appears. Reload the page: both statuses stay. In free mode the class change (step 3) is the only producer of items that reliably appears; monitor alerts need insights and an embedder.

### Step 7. The digest arrives in Mailpit

A8 builds the digest from the open inbox items and the routed monitor alerts of the last 7 days. It is sent only to the signed-in account email (never to an address typed into a project) and only through the Mailpit sender. There is no schedule yet. The trigger is a development-only page, and it does not exist outside development.

1. **Browser**, signed in (step 1), with at least one open inbox item (step 3 makes one): open http://localhost:3000/api/digest/send.
2. **Browser:** click "Send now". The page answers `{"sent":true}`. `{"sent":false,"reason":"empty"}` means nothing is waiting, so no mail is sent. `opted_out` means you used the opt-out link.

**Verify:** Mailpit at http://localhost:8025 shows exactly one new message, "Your Wisentry digest: ...", to the signed-in address. It ends with an "Opt out of these digests" link. Opening the link shows a confirm button, and clicking it stops later digests for this account.

## 6. Run the e2e alpha test (PC terminal)

The Playwright script in `e2e/` walks the same seven steps as one founder. It runs on this PC only, refuses any URL that is not localhost, and is not part of CI or the root `npm test`. A failing step skips the steps after it, and step 7 is marked `test.fixme`. Details: `e2e/README.md`.

1. **PC terminal**, with the stack from section 3 up:
   ```bash
   cd e2e
   npm i
   npx playwright install chromium
   ```
2. **PC terminal**, in `e2e/`. Check the helpers first; this needs no stack and no browser:
   ```bash
   npx playwright test --project=unit
   ```
3. **PC terminal**, in `e2e/`. Run the alpha path:
   ```bash
   npx playwright test --project=alpha
   ```
   `npx playwright test` with no project runs both.

Optional env vars for the test run (names and defaults from `e2e/README.md`):
- `E2E_BASE_URL`, default `http://localhost:3000`. It must match `AUTH_SITE_URL` on web.
- `E2E_MAILPIT_URL`, default `http://localhost:8025`. Read only: the test never deletes mail.
- `E2E_EMAIL`, default `founder-<run>@example.test`. It must be on a `.test` domain. By default each run signs in as a new founder.

**Verify:** the list reporter prints one line per step. On failure, Playwright keeps a trace and a screenshot for the failed step. Today the alpha project is expected to stay red until the alpha bricks have landed.

## 7. Known gaps today

| Gap | Effect on the alpha path | Where |
| --- | --- | --- |
| Free mode has no embeddings | Insight, monitor and listener runs finish without embeddings and say so (`embeddings: off_free_mode`). Only exact-match monitor alerts fire. Before #207 merges, free mode can still try Bedrock embeddings, which are blocked. Choosing a free embedding provider is a founder pick | PR #207 (A5) |
| Some board widgets show "Not live yet" | Widgets with no live source for the project show an honest pending card instead of sample rows | PR #209 (A2b, live overview), branch `feat/a2b-overview-live` |
| The digest has no schedule | Step 7 sends only from the development "Send now" page; SES stays off until Z | A8, branch `feat/a8-digest` |
| No consent after magic-link sign-in | The first Guide turn answers "The Guide could not answer. Try again." (`consent_required`) | PR #204 (A1) |
| The Guide does not yet offer class chips on this base | Step 3 cannot pass | PR #196 (C4), on the C stack |
| Inbox Approve and Decline end to end | Step 6 needs the decide flow and items to decide | PR #183, then #197 |
| No first run after onboarding | The board stays nearly empty until the daily schedules fire | PR #210 (A3, onboarding hand-off and first run), branch `feat/a3-onboarding-first-run` |
| Engine answers are stubs | Studio evidence in step 5 is stub data while `VIS_RUN_TYPE` is unset; real engines are paid (A7) | Founder approval needed |
| OpenRouter free cap | About 50 requests a day for the whole account | `agents/src/free-models.ts` |

## 8. Reset and teardown (PC terminal)

**Start a fresh founder.** Each e2e run already signs in as a new `.test` address. By hand, open a private browser window (or clear the cookies for `localhost:3000`) and sign in with a different `.test` address.

**Clear Mailpit.** The mailpit service has no volume, so recreating the container empties it:
```bash
docker compose rm -sf mailpit
docker compose up -d mailpit
```
**Verify:** http://localhost:8025 shows an empty inbox.

**Rebuild after pulling code:**
```bash
docker compose up --build -d
```
New migrations run on their own through agents-migrate. **Verify:** as in section 3.

**Stop the stack, keep the data:**
```bash
docker compose down
```
**Verify:** `docker compose ps -a` lists nothing for the `wisentry` project. The next `docker compose up -d` brings the same projects and users back.

**Wipe the local database (deletes all local data).** This removes the `pgdata` volume: every local project, user, run and inbox item is gone. Only do it when you mean to:
```bash
docker compose down -v
docker compose up --build -d
```
**Verify:** `docker compose logs agents-migrate` shows every migration applied again, then `migrate: done`.
