# Build order: brick by brick

Status: design draft. Brick 0 recorded 2026-11-05; brick 1 see section 8. Written 2026-11-05. Order follows dependencies, as in `priority-roadmap.md`. Every brick ships something that runs end to end, has an eval or test, and leaves the system working.

## 1. How each brick is built (the working method)

Standing rules for every session (decisions, models, subagents, token and safety rules): [`session-rules.md`](session-rules.md).

| Step | Skill / practice | Output |
|---|---|---|
| 1 | `superpowers:brainstorming` for anything with user-facing behaviour | A short written design for the brick |
| 2 | `superpowers:writing-plans` | Task list under `docs/superpowers/plans/` |
| 3 | `superpowers:test-driven-development` | Schemas and services first, workflows with fake agents, then one real-model eval |
| 4 | Mastra skills for each primitive (`mastra-agents`, `mastra-workflows`, `mastra-processors-guardrails`, `mastra-evals`, ...) | Verify each API against `node_modules/@mastra/*/dist/docs/` before writing it |
| 4b | Context-engineering skills (`project-development`, `context-optimization`, `context-degradation`, `tool-design`, `evaluation`, ...; map in `02-agent-design.md` section 11) | Context decisions per agent recorded in its card; each skill-suggested change proven by an eval before it stays |
| 5 | `superpowers:verification-before-completion`, then `npm run build && npm test` and the Mastra package's own tests | Exit check evidence, not claims |
| 6 | Trace review in local Studio | Cost and latency noted in the brick's record |

One change at a time per eval run (prompt, model, or tool), so improvements can be attributed.

## 2. Before brick 1: decisions that block building

| # | Decision | Needed by | Recommendation |
|---|---|---|---|
| D1 | Postgres for Mastra | Brick 1 for development; the AWS step for production | Development: the `pgvector/pgvector:pg17` container. Production (later): direct `pg` to Aurora in a separate schema, with the security-group change and `pgvector` confirmed (`01-architecture.md` 6.2) |
| D2 | Where Mastra runs (separate server vs in the app) | Brick 1 | Separate server (`01-architecture.md` 6.1) |
| D3 | Auth for the app (sign-in method, who logs in) | Before real users at brick 3 | Open since `docs/stack.md`; a dev session is enough to build |
| D4 | Anonymous guest preview in v1? | Brick 3 | No; signed-in only, as the long-list review deferred guest preview |
| D5 | Model providers for generator and judge | Brick 1 | Decided for testing: generator on Ollama Cloud or OpenRouter, judge on Gemini (`01-architecture.md` 6.4). No local models. Production models chosen later and re-baselined |
| D12 | Embedding model and vector size (AWS) | Brick 4 | Test Bedrock candidates on multilingual fixtures; verify region and model access; the vector column size follows the model (`01-architecture.md` 6.4) |
| D6 | Observability store for metrics | Brick 1 | **Decided 2026-11-05:** `PostgresStoreVNext` (`@mastra/pg`) in the same Postgres, traces and metrics together; production store chosen at the AWS step. Mastra's `TokenCostControl` needs a metrics-capable store, but our own usage table is the authoritative cost record, so this does not block the cost caps |
| D11 | Which AWS services replace the containers in production | After the Docker-only phase | Decided later by the founder; the rules in `01-architecture.md` 6.3 keep it a configuration change |
| D7 | Is the first report free and automatic at the end of onboarding? | Brick 3 | Yes, capped (see budgets below) |
| D8 | Tier 1 scope: all 31 components or a cut? | This document | Build the cut in section 3; the other Tier 1 items follow in bricks 8 to 10 |
| D9 | Brief says objection mining and experiments are Phase 2; the long list makes them Tier 1 | Brick 6 | Confirm when the MVP scope is written |
| D10 | Data gates G1 (demand), G2 (terms), G3 (cost) and flags 2a to 2c | Bricks 5, 9, 11 | Unchanged and still open; they gate the Listener's customer use, country statistics and the lead chain |

## 3. The bricks

Dependencies run top to bottom. Bricks marked "parallel" can be built by separate sessions once their dependencies are done and they touch different files.

| # | Brick | Scope | Depends on | Exit check |
|---|---|---|---|---|
| 0 | Prerequisites | Decisions D1 to D3, D5, D6; env var list; this doc set reviewed | none | Decisions recorded in `handoff.md` |
| 1 | **Mastra skeleton and Docker stack** | `agents/` package with one registered hello agent, Postgres storage, tracing to storage, `SensitiveDataFilter`, scorer registered, `mastra dev` Studio runs, a Next gateway route reaches it with a fake session; Compose file with Postgres (pgvector), the Mastra server, the web app and Mailpit; migrations; `.env.example` | 0 | `docker compose up` starts the whole stack from open-source images plus our two images; agent answers through the gateway; thread and trace persist across a restart; a unit test and one eval run pass in CI; a simulated slow first database call does not break the first request |
| 2 | **Brief** (O02) | Brief schema and table with versions and `fieldStatus`; `briefFromSite` workflow (fetch cache, injection check, extraction, merge, source suggestions); adversarial fixtures | 1 | 20 sites meet the extraction bars in `02-agent-design.md` 9; zero injection pass-through; per-site cost and time recorded |
| 3 | **Onboarding Guide** (O01) | `onboardingTurn` workflow, planner, finalize, streaming route, chat UI and Brief panel with shadcn, edit by chat, resume, caps, analytics hooks | 2 | The five acceptance checks in `03-onboarding-experience.md` section 10 |
| 4 | **Evidence Ledger and Verifier** (X01, P02) (parallel with 3) | Ledger tables and functions (including the vector column, so D12 is decided first), claim and evidence schemas, deterministic checks, judge step, output processor that rejects unknown evidence ids | 1 | Fixture claims: supported pass, unsupported and invented-id claims are rejected, partial ones downgraded; all deterministic checks unit-tested |
| 5 | **Listener** (D04, D03, S16, S01, S15, P13, P15) | Source adapter interface, Linkup adapter (plan B, flag 2b), query builder, freshness gate, page fetch with retry, classifier step, dedup, schedule, run records and cost quote | 2, 4 | Run on 4 niche Briefs: posts normalised and deduplicated, stale pages dropped before fetch, classifier measured on a labelled sample, cost per project per day recorded, idempotent when a schedule fires twice |
| 6 | **Insight modes** (I10 explore/segments/objections, I01, I05) | Workflows per mode, read-only evidence tools, claims through the Verifier, quote miner | 4, 5 | Golden Briefs: 0 unsupported claims shipped, every claim cites ledger ids, groundedness judge above the bar set in the first run |
| 7 | **Evidence Report** (R01) and workspace UI | Parallel section workflow, gaps list, contradiction pass, live-filling report page, evidence explorer view, thumbs feedback | 3, 6 | 5 golden projects: every sentence maps to a claim, gaps are named, a failed section does not fail the report, report appears section by section |
| 8 | **Guards hardened** (P07, P11, P12, P08, P10) | Cost and quota service with quotes and monthly caps, privacy (hashing, expiry, consent, data requests), injection shield review, live scorers and CI gate, approval inbox | 3, 7 (cheap versions land inside bricks 1 to 7) | Spend caps stop a run mid-way with a clear message; data deletion works; CI blocks a deliberate regression; approval resume works after a restart; trace privacy decided (traces store full message text today, so only synthetic messages in tests and evals until then) |
| 9 | **Country Opportunity** (I13, X03) | Statistics collector, region tags, ranking with stated gaps | 5, terms check | Blocked until the statistics terms check passes; then country ranking states data gaps and never presents social volume as market size |
| 10 | **Experiments** (I18) | Hypothesis, audience, channel, metric, decision rule per experiment, linked to claims | 6, 7 | Three experiments per report, each with a decision rule and linked claims |
| 11 | **Lead chain, experimental** (Q01, Q07, E01, X02, Q10, R03) | Lead scoring, thread reading, rules cache, reply drafts through the Verifier, app inbox and email | 5, 4, source freshness | Blocked until a fresher source passes the terms check and the freshness test; labelled experimental in the UI |

Everything not named (Tier 2 and 3) waits until its brick is planned.

### 3.1 Validating the Listener before official APIs

The goal is to prove the machinery works (adapter, dedup, freshness gate, classifier, ledger, report) before Reddit or X access exists. Climb this ladder; each rung is cheaper and more repeatable than the next.

| Rung | Source | What it proves | Limits |
|---|---|---|---|
| 1. Replay | A `replay` source adapter reading the saved runs in `research/g1-runs/` (about 4.5 MB: search results, pro-fetched thread pages with comments, and the labelled sheet of 64 threads) | The whole pipeline end to end, deterministically, with no network and no cost. Becomes the golden dataset for the classifier, dedup and freshness checks, and runs in CI | The data is from 2026-11-03, so the freshness gate must take "now" as an injectable clock. The labels are mine, not yours (`g1-pilot-labels.csv` has a `YOUR_LABEL` column to fill, and a second labeler is still needed). Stored Reddit text stays internal: no customer, demo or repo-public use while Linkup terms (flag 2a) are open |
| 2. Free open APIs | Hacker News API, Bluesky public stream or search, Mastodon public API (all marked "unverified candidates" in the roadmap; check each one's terms first) | The live path: scheduling, throttling, real timestamps, idempotent re-runs, adapter swap | Audience is mostly not B2C, so use these for mechanics only, never as G1 demand evidence |
| 3. Fetch layer on pages we may read | The founder's own site (brick 2), competitor pages, RSS or sitemaps. Plain HTTP first; Scrapling only if the eval shows JavaScript-heavy sites failing (`01-architecture.md` 6.5) | The `briefFromSite` and competitor paths on real pages | Not a source of leads |
| 4. Linkup live (plan B) | Small, capped runs | The real plan B route and its cost per run | Known to return late, stale threads |

Not on the ladder: scraping Reddit or X with Scrapling or any scraper, even "just for tests". It breaks R5, risks bans, and gives results we cannot replay.

What passing proves: the mechanics. What it cannot prove: that there is enough fresh B2C demand (G1) or a fresh lead source (flags 2b and 2c). Those gates stay open.

Brick 5 exit check addition: the full Listener run passes in replay mode in CI with the network disabled.

## 4. Cheap versions that land early, inside bricks 1 to 7

Guards are not a late phase. Each brick ships with its own minimum:

| Guard | Minimum in the first brick that needs it |
|---|---|
| Injection | Brick 2: normaliser and detector (strict) on fetched text |
| Privacy | Brick 1: sensitive-data filter on traces; brick 3: PII detector on chat; no emails or idea text in logs |
| Cost | Brick 2: per-call timeout and token cap; brick 3: per-onboarding ceiling; brick 5: run quote |
| Quality | Brick 1: eval harness and CI step; every later brick adds its dataset |
| Observability | Brick 1: trace per run with ids only |

## 5. Proposed budgets (guess, replace with measured numbers)

| Run | Proposed cap | Replace after |
|---|---|---|
| Onboarding (all turns plus site read) | A few cents of model spend; 20 turns hard | Brick 3 |
| First report | Inside the AI allowance in the G3 draft (about $3.4 a month per project including everything else) | Brick 7 |
| Daily Listener | Model spend for classification only; source cost is separate (about $0.35 a day on Linkup) | Brick 5 |
| Explore (broad scan) | Own quote, shown to the user before it runs | Brick 6 |

If measured costs break the G3 margin, the levers are: run the Listener every 2 days, classify fewer pages, cache more, use a cheaper tier for Insight drafts, or raise the price. Decide with numbers, not here.

## 6. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| Mastra APIs differ from the skills | Rework | Verify each API against the installed package docs before writing code; brick 1 is deliberately a thin slice |
| Cold Aurora adds seconds to the first turn (appears only on AWS, not in Docker) | Onboarding feels broken | Warm on page load; keep a visible typing state; keep the slow-first-call test from brick 1; consider a minimum capacity once usage justifies it |
| Docker passes but AWS behaves differently | Surprises at the production move | Same Postgres major version and extensions, migrations only, everything via configuration (`01-architecture.md` 6.3) |
| Streaming an agent step through a workflow route is awkward | UI work | Fall back to `agent.stream` in a route with the planner outside (`03-onboarding-experience.md` 8.1) |
| Linkup freshness stays near zero | Thin lead and evidence feed | Source adapter interface; Reddit official API application; lead chain stays experimental |
| Inference in finalize is wrong too often | Founders distrust the report | Labels, quotes, an edit path, and the "edits after finalize" metric |
| Tier 1 is too large | Slow first value | Section 3 cut: bricks 1 to 7 only deliver the report-first core |
| Judge shares blind spots with the generator | False confidence | Different providers; read judge reasons; human spot checks in the 15 to 30 founder pilot |
| EE-only or beta Mastra features creep in | Licence or stability surprises | The "do not use" list in `01-architecture.md` 5.2 is a review checklist for each PR |

## 7. Definition of done for the first release (bricks 1 to 7)

A signed-in founder pastes a URL, chats briefly (or not at all), continues, and watches a verified, source-linked report build in the workspace. Every claim traces to evidence, gaps are named, spend is capped and visible to us, nothing posts anywhere, and the whole path is covered by tests and evals that run in CI.

## 8. Status

| Brick | Status | Notes |
|---|---|---|
| 0 Prerequisites | Done 2026-11-05 | Decisions recorded in `docs/handoff.md`; D6 changed to `PostgresStoreVNext` (traces and metrics in the same Postgres). |
| 1 Mastra skeleton and Docker stack | Done 2026-11-05 (CI job untested until a PR) | Evidence: real call through the gateway answered (`ollama-cloud/gpt-oss:20b`); after restarting agents and db the thread kept its messages, 17 trace spans persisted, and a follow-up in the same thread used the history; `eval:live` verdict `passed` (5 items, generator `ollama-cloud/gpt-oss:20b`, judge `google/gemini-3.1-flash-lite`); mock-model eval passes in `agents` tests. See `docs/superpowers/plans/2026-11-05-brick-1-mastra-skeleton.md`. |
| 2 Brief (O02) | Built; real-model eval waits for founder review of the ground truth | Code, 178 agents tests, adversarial fixtures (10 of 11 pages stopped without a model; 1 model-only), migration with ledger, 17 of 20 real homepages snapshotted (3 blocked: 403, 403, 429), 15 ground-truth Briefs written (2 pages are JS shells). Run `npm run eval:brief` for the exit-check numbers. |
| 2b Render fetcher (Crawlee) | Built; live check on Duolingo/Habitica and the on/off eval wait for the founder's OK | `fetcher/` package (24 unit tests, 15 real-Chromium tests), fallback wired into `briefFromSite` (render only when plain HTTP gives a JS shell), compose profile `render`. See `docs/agents-system/01-architecture.md` 6.5.1. |
| 3 to 11 | Not started | |

Findings from building brick 1 (docs corrected in the same commit):

1. `PostgresStoreVNext` requires an explicit `observability` connection. In dev it reuses the same database in its own schema (`mastra_obs`) and logs a warning at construction. Its docs call it low-volume only.
2. `modelSettings.timeout` is an object (`totalMs`, `stepMs`, `firstChunkMs`), not a number.
3. `runEvals` returns `verdict` only when `gates` are passed; plain `scorers` return averages.
4. `npm ci` fails on this dependency tree unless `legacy-peer-deps=true` (npm resolver bug); `agents/.npmrc` sets it.
5. A bare `docker build` of the web image fails by design without `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (production guard). The default (production) image is unchanged by this brick.
6. Mastra's built-in REST routes (`/api/memory`, `/api/observability`, `/api/logs`) are exposed by the agents server; they sit behind the internal token and must not be published beyond the private network.
7. Open for brick 8 (privacy): `SensitiveDataFilter` redacts secret-like fields only; `MastraStorageExporter` still stores full message text in traces, readable through `/api/observability`. Decide span redaction or retention before real founder data. Also: `SimpleAuth` compares the token by key lookup (not constant time) and `AGENTS_URL` is not forced to https; acceptable on the private Docker network, revisit at the AWS step.

Findings from building brick 2 (docs and code corrected in the same commits):

8. Real homepages are big: 3 of 20 exceeded a 1 MB cap, so the fetch cap is 3 MB. Of 20 sites, 3 refused plain HTTP (2x 403, 1x 429; not worked around) and 2 of the 17 fetched are JS shells (Duolingo, Habitica). Those two counts feed the Scrapling decision: plain HTTP covers 15 of 20 (75%).
9. Reviews found and fixed before merge: SSRF through IPv6-embedded IPv4 (`::ffff:169.254.169.254`, NAT64, 6to4, Teredo), a robots.txt regex that could freeze the event loop (now a linear matcher with rule caps), fullwidth look-alikes defeating the delimiter escape and scan (NFKC in the cleaner), more hidden-text carriers, a real quote vouching for an unrelated product name (name fields must appear in their quote), swallowed errors hiding the cause of a failure, and a migration runner that re-ran every file on every boot (now a ledger with a lock).
10. Known limit: text hidden by CSS classes from a stylesheet cannot be detected without rendering. The model detector layer and the schema (no tools, observed/missing only, quote check) are the defence; `polite-social-engineering` in `fixtures/adversarial/` is the page that tests it.
11. Eval design choices from review: headline accuracy counts "both missing" as correct, so the eval also reports accuracy over only the fields the key says are present; Wilson intervals are shown (n is small); judge failures make the run invalid instead of scoring as wrong; the eval judge is a different Gemini model than the injection detector.
12. Browser-side SSRF is different from server-side SSRF: Playwright routes do not see HTTP redirect hops of navigations (verified by experiment: the redirect target was hit), and a popup opened by the page needs a context-level route. The renderer therefore fetches navigations itself with redirects off and replays redirects as guarded client-side navigations; real-Chromium tests cover redirect-to-private, redirect loop, sub-resource XHR/image to private targets, popups, downloads, 403 (one request, no retry), oversize pages and an infinite script loop.
13. Crawlee's own `respectRobotsTxtFile` fetches robots.txt from the Node process, outside the browser guard, so the fetcher does that check itself. Crawlee is used for the browser pool, queue and lifecycle.
14. Review of the fetcher found, and the code now fixes: redirects on scripts/XHR (not just navigations) bypassing the route guard (every request is now fetched with redirects off and each hop checked), shared state between concurrent pages, a crawler that could die while `/health` stayed green (now 503, and the process exits), transient render failures cached as permanent shells (only lasting answers are cached; older cached shells are retried when a renderer exists), and a forgeable internal redirect marker (per-process nonce). Open on purpose: DNS rebinding needs the network guard described in `01` 6.5.1; robots.txt is checked on the first host only and an unreachable robots.txt means "allowed" (RFC 9309 says 5xx should mean "disallowed"; the plain fetcher has the same policy).
15. A bug the stricter checks caught: an `opacity` rule widened for review made `opacity: 1` and `opacity: 0.5` count as hidden, silently dropping visible text (Headspace's headline among it). Opacity is now parsed (only 5% or less is hidden). Closed `<details>` FAQ accordions are kept on purpose: they are one click away for a visitor and hold the best "what is X" sentences; they still go through the injection scan and detector.
