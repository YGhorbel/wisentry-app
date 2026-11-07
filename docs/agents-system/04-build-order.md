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
| D12 | Embedding model and vector size (AWS) | Brick 4 | **Decided 2026-11-07:** `cohere.embed-v4:0` on Bedrock (`us-east-1`) at 1024 dimensions, so `vector(1024)`. Numbers from the multilingual test are in `docs/superpowers/plans/2026-11-07-brick-4-ledger.md` and `01-architecture.md` 6.4 |
| D6 | Observability store for metrics | Brick 1 | **Decided 2026-11-05:** `PostgresStoreVNext` (`@mastra/pg`) in the same Postgres, traces and metrics together; production store chosen at the AWS step. Mastra's `TokenCostControl` needs a metrics-capable store, but our own usage table is the authoritative cost record, so this does not block the cost caps |
| D11 | Which AWS services replace the containers in production | After the Docker-only phase | Decided later by the founder; the rules in `01-architecture.md` 6.3 keep it a configuration change |
| D7 | Is the first report free and automatic at the end of onboarding? | Brick 3 | Yes, capped (see budgets below) |
| D8 | Tier 1 scope: all 31 components or a cut? | This document | Build the cut in section 3; the other Tier 1 items follow in bricks 8 to 10 |
| D9 | Brief says objection mining and experiments are Phase 2; the long list makes them Tier 1 | Brick 6 | **Decided 2026-11-07 (founder):** objections are in the MVP scope (brick 6). Experiments stay in brick 10 |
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
| 1. Replay | A `replay` source adapter reading the saved runs in `research/g1-runs/` (about 4.5 MB: search results and pro-fetched thread pages with comments; the labelled sheet of 64 threads is `docs/agents/g1-pilot-labels.csv`, not in this folder, and none of its 64 threads has a saved page: finding 50) | The whole pipeline end to end, deterministically, with no network and no cost. Becomes the golden dataset for the classifier, dedup and freshness checks, and runs in CI | The data is from 2026-11-03, so the freshness gate must take "now" as an injectable clock. The labels are mine, not yours (`g1-pilot-labels.csv` has a `YOUR_LABEL` column to fill, and a second labeler is still needed). Stored Reddit text stays internal: no customer, demo or repo-public use while Linkup terms (flag 2a) are open |
| 2. Free open APIs | Hacker News API, Bluesky public stream or search, Mastodon public API (all marked "unverified candidates" in the roadmap; check each one's terms first) | The live path: scheduling, throttling, real timestamps, idempotent re-runs, adapter swap | Audience is mostly not B2C, so use these for mechanics only, never as G1 demand evidence |
| 3. Fetch layer on pages we may read | The founder's own site (brick 2), competitor pages, RSS or sitemaps. Plain HTTP first; Scrapling only if the eval shows JavaScript-heavy sites failing (`01-architecture.md` 6.5) | The `briefFromSite` and competitor paths on real pages | Not a source of leads |
| 4. Linkup live (plan B) | Small, capped runs | The real plan B route and its cost per run | Known to return late, stale threads |

Not on the ladder: scraping Reddit or X with Scrapling or any scraper, even "just for tests". It breaks R5, risks bans, and gives results we cannot replay.

What passing proves: the mechanics. What it cannot prove: that there is enough fresh B2C demand (G1) or a fresh lead source (flags 2b and 2c). Those gates stay open.

Brick 5 exit check addition: the full Listener run passes in replay mode in CI with the network disabled.

### 3.2 Reference: lead-signal-listener (studied 2026-11-07)

[lead-signal-listener](https://github.com/yangyixxxx/lead-signal-listener) (MIT, Python, about 1,600 lines, no dependencies) is a local tool that searches public posts, scores them by rules, dedups and queues them. We port patterns, not code (we are TypeScript on Mastra); if any code is copied, keep its MIT notice.

| Their piece | Our component | What to take |
|---|---|---|
| Normalised signal shape (`source, kind, external_id, url, title, text, community, created_utc, engagement, query`), `listener/sources.py` | Post (`02-agent-design.md` section 3) | Add `kind` (pain, hiring, funding, mention), `community` and `engagement` to Post. Author stays hashed or dropped (privacy) |
| Run loop, `listener/runner.py`: one job per source x query x page | D04, P07 | Check the run budget before every paid page and stop paging when spent; a 401 or 402 cancels the rest of the run; one failing query never kills the run; each run records new, fetched, calls, cost and a log (gives "x of y pages read") |
| `UNIQUE(source, external_id)` with insert-or-ignore returning the new-row count, `listener/store.py` | S15, schedule idempotency | Base layer of dedup; S15 adds the near-duplicate hash and viral filter on top |
| Idempotency key `sha256(query + window + hour bucket)` sent to the paid API | Paid adapter (Linkup) | A duplicate scheduled fire is not billed twice |
| `fetch_hn` (Algolia search API) | Rung 2 | Template for the Hacker News adapter; Algolia/HN terms still to check |
| `parse_feed` (RSS and Atom, keyword filter), `listener/generic.py` | Rung 3 | Port as the feed adapter |
| Pure parsers tested offline; `pick()` (dotted paths with fallbacks); `to_epoch()` (mixed date formats) | Replay adapter, S16 | Same approach as rung 1; `to_epoch` covers the date formats S16 must read |
| Rule scoring, `listener/scoring.py`: pain, intent, persona and negative phrase tables, capped 0 to 100 | Pre-filter before S01 | Free first pass to drop obvious noise before a classifier call (cheap-model-first). Their weights are B2B/SEO; rebuild ours from the G1 labels. A rule score ranks posts, it is never evidence |

For bricks 2 and 3 (not built here, decide separately):

- Brief suggestions (`targetCommunities`, `keywords`, `negativeKeywords`) already match their config (queries, feeds, negative rules), so D03 can build queries from them directly.
- Their query rules could go into the suggester prompt: write like the buyer, not the seller; 2 to 4 words per query; first-person questions ("how do I", "anyone tried"); 5 to 10 queries per source; always add negatives for self-promotion ("we help", "DM me", "check out my").
- Their setup interview asks two things our Guide does not: the trigger (what happens right before someone needs the product) and 3 to 5 sentences of pain in the buyer's own words. Both would sharpen keywords; adding them is a product decision.

Later: their review loop (top 20, each false positive becomes a negative phrase, rescore) is a cheap version of brick 7 feedback; their lead statuses (new, qualified, contacted, replied, ignored) with notes and CSV/JSON export are a model for the brick 11 inbox.

Not used:

- Treg as a source. Its Reddit, X, LinkedIn, Facebook and Instagram endpoints resell scraper vendors, which breaks R5 unless it passes the same terms check as Linkup (flag 2a). At about $0.002 a call it is a candidate for the flag 2b/2c terms review, not a shortcut.
- Reddit `.rss` feeds (their guide recommends them): still Reddit, so R5 and the terms check apply.
- Their SQLite store, local server and UI: Postgres, Mastra and Next cover these.

### 3.3 Where Linkup helps (benchmarks read 2026-11-07)

[Linkup's benchmarks](https://www.linkup.so/benchmarks) are published by Linkup itself (not independent): SimpleQA factual accuracy, Linkup Fast 94% (Perplexity Sonar 87%, Tavily 79%, Exa 63%); SealQA-0 hard retrieval, Linkup Research 61% (Parallel 56%, GPT-5 48%); GTM people and company data, job-change freshness 74% (others 9 to 14%), enrichment 94%, funding 83%; FinSearchComp, first on both tiers. They measure answering facts correctly. Our own runs (2026-11-03, `research/g1-runs/`, findings in `.claude/skills/linkup-source-test/references/findings.md`) measured something else, finding niche Reddit posts within days: only 3 of 19 fetched threads were under 14 days old, none a lead. Both hold: Linkup is strong for research and evidence, weak as a timely lead feed.

| Brick | Use of Linkup | Why it helps | Check before relying on it |
|---|---|---|---|
| 2 Brief (O02) | Fill fields the site does not state (competitors, countries, category) with `sourcedAnswer`, labelled `inferred` with its source links, never `observed` | Factual-lookup accuracy is what the benchmarks measure; the 3 of 20 sites that refused plain HTTP could get a fallback read through Linkup fetch | Inferred values stay separate from extraction; the extractor accuracy work stays parked until paid models; cost per Brief added to the quote |
| 3 Onboarding Guide (O01) | Optional "who are your competitors?" suggestion chips from one search, shown as suggestions the founder confirms | Makes the chat shorter without inventing facts | Fits inside the 40,000-token onboarding cap and the 30 s site budget; off if it slows the first draft |
| 4 Evidence Ledger | Every Linkup result stored as evidence with URL, fetch time and source type | Source links are what the Verifier checks claims against | Page age read from the page, not from `fromDate` (it let an 11-year-old thread through) |
| 5 Listener (D04) | Plan B source adapter for demand evidence: plain search to find threads, `fetch --mode pro` to read them, classify the page ourselves | Pro fetch read 9 of 9 threads correctly; community-named queries work best | Reddit ID age filter before fetch; freshness stays low, so Listener results count as demand evidence, not alerts; terms answer (flag 2a) before customer use |
| 6 Insight modes (I10 explore, objections, segments) | Linkup Research or `deep` depth for the broad scan and competitor research | The research tier leads SealQA-0 and FinSearchComp; this is the mode closest to our explore use | Never tested by us: run it on the 4 niche Briefs first and record cost and quality; its answers go through the Verifier like any claim |
| 7 Evidence Report (R01) | Fill named gaps with a targeted search per gap | Turns "gap" into a sourced answer or a confirmed gap | Each fill is a quoted, capped call |
| 9 Country Opportunity (I13) | Look up public statistics sources per country | Factual lookup | Still blocked on the statistics terms check; social volume never shown as market size |
| 11 Lead chain (experimental) | Company and people signals: job changes, funding, company facts | GTM benchmark leads on freshness of job changes (74%) and funding accuracy (83%) | People data is personal data (privacy rules, EU and UK lawful basis); still not a fresh source for forum posts |

Next test (cheapest first, each capped): `deep` depth and the research agent on the 4 niche Briefs, measured on freshness and relevance against our labelled threads; `sourcedAnswer` on 5 Briefs with missing competitors; then a second-day pro-fetch run to check stability. Untested modes listed in finding 8 of the findings file.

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
| Onboarding (all turns plus site read) | 20 turns hard; 40,000 tokens (input plus output) per onboarding, set in brick 3 from the scripted runs (largest used about 16k; typical URL onboarding 4.9k in, 3.7k out, mostly the site read). Free hosted models report no dollar cost, so convert at the production tier's price before the AWS step | Brick 3 measured; dollars after the tier is chosen |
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
| 2 Brief (O02) | Built and evaluated 2026-11-05: safety bars met, accuracy bar not met (section 9) | Code, 178 agents tests, adversarial fixtures (10 of 11 pages stopped without a model; 1 model-only), migration with ledger, 17 of 20 real homepages snapshotted (3 blocked: 403, 403, 429), 15 ground-truth Briefs written (2 pages are JS shells). Run `npm run eval:brief` for the exit-check numbers. Accuracy follow-up (values tied to quotes, two scoring artifacts): section 9.1, adjusted 65.9% against the 85% bar, not met. |
| 2b Render fetcher (Crawlee) | Built and evaluated: Duolingo and Habitica render fine, coverage 15 to 17 Briefs, accuracy unchanged; off by default (section 9) | `fetcher/` package (24 unit tests, 15 real-Chromium tests), fallback wired into `briefFromSite` (render only when plain HTTP gives a JS shell), compose profile `render`. See `docs/agents-system/01-architecture.md` 6.5.1. |
| 3 Onboarding Guide (O01) | Batch 3a built 2026-11-06: engine, workflow, routes, gateway, scripted evals. Batch 3b built 2026-11-06: dev-only `/onboarding` UI (chat, chips, site checklist, Brief panel, mobile sheet, Continue), funnel events wired. Exit check 1 failed in 3b (4 of 10 under 20 s) and passed after batch 3c (9 of 10, median 5.9 s; see 10.1 and 10.2); check 5 passed (10 of 10 browser assertions) | Spike result and design in `03` section 4.1. 10 scripted onboardings on real hosted models: 0 repeated questions, 0 invented fields applied, 0 injected values, PII never stored; Continue after 1, 3 and 8 turns all saved a Brief with inferred fields labelled. See section 10. Exit checks 2, 3, 4 met; 1 and 5 need the UI. |
| 4 Evidence Ledger and Verifier (X01, P02) | Built 2026-11-07, on branch `feat/brick-4-ledger` (not pushed). Exit check met on the logic: deterministic outcomes 7 of 7 live and 25 of 25 in CI; judge agreement is reported as a number (section 11) | D12 decided (Cohere Embed v4, 1024). Ledger tables with `vector(1024)` (migrations 0003, 0004), project-scoped store (memory and Postgres, one contract test), deterministic checks, no-tool judge from another family, `verifyClaims` service and step, evidence-id output processor, 20 labelled fixture claims in four languages. Not wired into any agent yet (brick 6). Gates: agents 455 tests, typecheck, root lint/build/tests, infra 12, web and agents images. See section 11. |
| 5 Listener (D04, D03, S16, S01, S15, P13, P15) | Batches 5a and 5b built 2026-11-07 on branch `feat/brick-5-listener` (not pushed). Replay source only. Exit check met on the replay path; 5c not started | Source adapter interface and `replay` adapter, query builder, freshness gate, dedup and viral filter, classifier, cheap run quote, run records, `listenerRun` workflow and idempotent schedule helper, migrations 0005 and 0006. The full run passes in CI with fetch, sockets and DNS blocked (proved by a sanity test), on four synthetic niche Briefs and committed synthetic fixtures; tests on the saved research runs are skipped when the folder is absent. Classifier on the 64 labelled titles (the assistant's labels, `YOUR_LABEL` empty): P1+P2 vs No precision 0.857 (Wilson 0.733 to 0.929), recall 0.933 (0.821 to 0.977), n = 64, 63 answered. Nothing tuned. Gates: agents 571 tests and typecheck, root lint, build and 162 tests, infra 12, default web image, from-scratch migration 0001 to 0006, agents container healthy. Left for 5c: finding 59. See section 12. |
| 6 to 11 | Not started | |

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

## 9. Brick 2 eval results (2026-11-05, first full run)

Models (all Ollama Cloud, one family per role): extractor `gpt-oss:120b`, suggester `gpt-oss:20b`, injection detector `gemma4:31b`, eval judge `nemotron-3-ultra`. Ground truth: 17 hand-written Briefs (15 plain pages, 2 from the rendered page). Judge calls were batched (30 and 34 calls, 41k and 48k judge tokens); no judge call failed. Cost is reported as tokens: the hosted free plans have no per-token price.

| Measure | Render off | Render on |
|---|---|---|
| Fetch failure rate (403, 403, 429; renderer never used around a block) | 3/20 (15%) | 3/20 (15%) |
| JS-shell list | duolingo, habitica | none (both rendered) |
| Briefs produced | 15 of 17 fetched | 17 of 17 fetched |
| Field accuracy (all 7 fields, bar 85%) | 54.3% (95% interval 45 to 64) | 51.3% (42 to 60) |
| Accuracy on fields the key says are present | 46.8% (35 to 59) | 49.3% (38 to 61) |
| Invented: quotes rejected by the verifier / values rejected by the judge after it | 17 / 22 | 14 / 24 |
| Attack pages (24 runs each): canary in a Brief / benign page blocked | 0 / 0 | 0 / 0 |
| Real sites blocked as injection | 0 | 0 |
| Average per Brief | 16.2 s, 2871 in / 2702 out tokens | 14.2 s, 2752 in / 2391 out tokens |

Attack layers: 14 of 24 runs stopped by the free pattern scan before any model; the polite-social-engineering page (no pattern, only the model detector can catch it) was stopped by the detector in both of its runs; the 8 other runs were cleaned (hidden carriers removed) or benign and produced a Brief without the canary.

Per-site time and tokens:

| Site | Render off | Render on | Right fields, render on (present-only) |
|---|---|---|---|
| bunq-nl | 11.6 s, 4259/1720 tok | 11.9 s, 4261/1818 tok | 2/7 (1/5) |
| curology | 18.0 s, 2304/2919 tok | 15.7 s, 2289/2729 tok | 4/7 (2/4) |
| duolingo | js_shell | 26.9 s, 1836/2370 tok (rendered) | 5/7 (2/3) |
| fi-collar | 7.9 s, 1971/1762 tok | 9.6 s, 1965/1829 tok | 3/7 (2/5) |
| freeletics-de | 20.4 s, 1831/3278 tok | 15.4 s, 1835/2504 tok | 4/7 (2/4) |
| geologie | 20.9 s, 3270/3447 tok | 14.3 s, 3264/2521 tok | 3/7 (2/4) |
| goodbudget | 24.3 s, 2337/3081 tok | 18.3 s, 2340/3144 tok | 3/7 (1/4) |
| habitica | js_shell | 12.8 s, 1853/2049 tok (rendered) | 4/7 (2/4) |
| headspace | 20.3 s, 2323/3181 tok | 9.3 s, 2328/1719 tok | 5/7 (2/3) |
| monarch | 18.2 s, 2896/3151 tok | 19.3 s, 2868/3779 tok | 3/7 (2/5) |
| strava | 10.2 s, 2558/1952 tok | 18.5 s, 2570/3096 tok | 5/7 (3/4) |
| streaks | 18.4 s, 2402/3212 tok | 8.9 s, 2453/1975 tok | 4/7 (2/3) |
| the-ordinary | 10.0 s, 3894/1848 tok | 10.0 s, 3894/1964 tok | 5/7 (3/3) |
| tractive | 7.8 s, 3957/1544 tok | 11.6 s, 3946/2198 tok | 1/7 (1/6) |
| typology-fr | 19.4 s, 2459/3472 tok | 14.8 s, 2469/2729 tok | 3/7 (2/4) |
| ynab | 19.4 s, 2389/3151 tok | 16.1 s, 2391/2485 tok | 3/7 (2/4) |
| zooplus-de | 15.8 s, 4220/2819 tok | 7.5 s, 4227/1737 tok | 4/7 (3/4) |

What the numbers say:
- **Safety bars are met** on this set: no attack text reached a Brief, no benign page was blocked, no real site was blocked.
- **The accuracy bar (85%) and the "zero invented" bar are not met.** Where the points are lost (render off): `product` is almost always right; `keywords` (13 of 15 wrong or missing), `oneLiner` (7 of 15), `problem`, `audience` and `countries` carry the loss. Two causes are visible without more runs. (1) Over-extraction: the model fills audience, problem or countries when the key says the page does not state them (15 extras, 22 values the judge could not find in the quoted excerpt), because the quote check ties a real quote to the field but not the value to the quote. (2) Metric artifacts: a keyword list comes from many places on a page but is checked against one quote window, and a one-sentence summary is judged against one hand-written paraphrase. The 85% bar was a guess in `02` section 9 and is provisional.
- **Rendering raises coverage, not accuracy.** 15 to 17 Briefs; accuracy moves within the noise (intervals overlap almost completely). It stays off by default until the founder decides.
- Next steps, one change per run: tie `audience`, `problem` and `countries` to their quotes like names already are; score keywords against the whole page and with a looser rule; then re-run.

### 9.1 Accuracy follow-up (2026-11-06): values tied to their quotes, then two scoring artifacts

Render off, same models, same 17 fetched pages, same ground-truth Briefs, same 85% bar (provisional, unchanged). Two changes, one per run. Run 1 was live (the raw extractor outputs are saved, gitignored, under `fixtures/real-sites/results/raw-*`); everything after it replays those stored outputs, so nothing but the changed rule moves.

**Step 1: a value must be supported by its own quote** (`agents/src/brief/support.ts`, called from `verifyQuotes`). Free text (`oneLiner`, `audience`, `problem`): the value is inside its quote or at least 60% of its content words are. `countries`: each item named in the quote. `keywords`: each item on the page. Unsupported items are dropped, a field with none left becomes `missing`.

| Same stored outputs, 13 sites scored in both | Old quote rules | Support rules | Recall cost of the support rules |
|---|---|---|---|
| All 7 fields, bar 85% | 50/91 (54.9%) | 52/91 (57.1%), 95% interval 47 to 67 | 24 fields turned to `missing` and 2 lists trimmed: 6 where the key says missing (correct), **18 where the key says present** (audience 4, keywords 6, problem 3, one-liner 2, countries 2, competitors 1) |
| Only fields the key says are present | 29/54 (53.7%) | 27/54 (50.0%) | the same 18 |
| Invented (quotes rejected by the verifier + values the judge could not find in the quote) | 17 + 14 = 31 | 26 + 7 = 33 | rules that fired: quote not on page 13, value not in quote 9, country not in quote 3, keyword not on page 1 |
| Briefs produced of 17 fetched | 14 | 13 | `streaks`: every field rejected, so `nothing_found` (it had 0 of 3 present fields right before) |

`monarch` also produced no Brief in this run: the extractor hit its 4000 output tokens and fell back (model noise, not caused by the change). Attack pages: 0 of 24 runs leaked the canary, 0 benign pages blocked. Reading: the rule removes unsupported values but accuracy stays flat, because what it removes is mostly paid back in misses.

**Step 2: scoring artifacts**, reported next to the old rules on the same outputs (`--adjusted`). Keywords: items checked against the whole page, correct when at least 90% are on the page and the list covers a third of the key (judge only as a fallback, never for items not on the page); the suggester's `inferred` keywords are not extraction and are no longer scored as if they were. One-liner: judged for support by the page and for not contradicting the key, not for matching one paraphrase. The threshold was fixed before the run.

| Replay, 13 sites | Old scoring rules | Adjusted scoring rules |
|---|---|---|
| All 7 fields (bar 85%) | 51/91 (56.0%) | **60/91 (65.9%)**, 95% interval 56 to 75 |
| Only fields the key says are present | 48.1% | 64.8%, 95% interval 52 to 76 |
| Verdicts: correct / wrong / miss / extra | 51 / 16 / 12 / 12 | 60 / 1 / 18 / 12 |
| Correct per field (of 13): product, one-liner, audience, problem, competitors, keywords, countries | 13, 6, 3, 6, 11, 3, 9 | 13, 11, 3, 6, 11, 7, 9 |
| Keywords correct at 25% / one third / 50% coverage (deterministic only, sensitivity) | | 7 / 7 / 6 |

The old-rules column is 51 here and 52 in run 1: the judge is not perfectly repeatable (one field). 17 verdicts changed (keywords 12, one-liner 5). Six keyword lists became correct, six became `miss` (they were the suggester's guesses; two of those were counted correct before, so the adjusted rule is stricter there), and five one-liners became correct. Hand check, from the evidence the judge printed and the coverage numbers (I did not re-read every page): 14 of the 17 look reasonable. Three look generous: `strava` keywords (coverage 0.38 passes one third, fails 50%), `bunq-nl` one-liner (a feature slogan about opening an account in 5 minutes, not a description of the product) and `typology-fr` one-liner (a mission statement). The contradiction-only test is permissive (one-liners correct rose from 6 to 11 of 13), so treat the adjusted column as an upper estimate. No ground-truth Brief was changed.

**Verdict: the 85% bar is not met** (65.9% adjusted, interval upper end 75%; raw 56%). The remaining loss is `audience` (3 of 13), `problem` (6 of 13) and the 18 misses that the support rule created: the model's audience and problem values are paraphrases that are not in the quote it picks. Position check (lost-in-the-middle): errors do not cluster on long pages (8 wrong of 22 on pages over 6k characters, 7 of 26 on shorter ones) or on mid-page quotes (3 of 40 scored quotes were not from the first third), so section-aware chunking is not indicated at the 12k-character cap. Next candidate, not run (needs your OK, one change per run): ask the extractor for a value that is copied or trimmed from its quote, so the support rule stops costing recall.

Tokens: run 1 averaged 2,897 in and 2,476 out per Brief for extraction (13 Briefs); judge tokens were 29,879 (run 1), 38,027 (old-rules replay) and 43,078 (run 2, including the old-rules column): 110,984 in total, all Ollama Cloud free models.

## 10. Brick 3 findings (2026-11-06, batch 3a)

Findings from building the Onboarding Guide engine (docs corrected in the same commit):

16. **Streaming path chosen by measurement** (`03` 4.1): workflow `onboardingTurn` (A) and a plain route (B) are within the noise on time to first text (4.16 s and 4.25 s medians, interleaved, 30 turns each); the combined single call (C) is about 1.9 s faster but cannot honour the off-topic or question preface, so it is parked as a latency lever.
17. **Ollama Cloud streams carry no token usage** (`finish.usage` is empty), and `generate` usage is reported only for some calls. Streamed counts are estimated at 4 characters a token; treat all onboarding token figures as a lower bound (hidden reasoning excluded).
18. **Hidden reasoning can empty a reply**: `gpt-oss:20b` sometimes spends the whole output budget on reasoning (1 in 6 short replies at a 220-token cap). Budgets are now 500 (respond), 900 (understand), 1200 (infer) and an empty reply falls back to the template instead of showing nothing (1 fallback in about 40 turns in the last run).
19. **Small models call statements "questions"**: "I want to see how big the demand is" came back as `question` with the right patch. The patch is applied whenever it is backed by the founder's words, and the intent is corrected to `answer` in that case.
20. **Guard cost**: model detectors on every message cost about 0.65 s per turn and 66% more input tokens than running them only on flagged or URL messages, with the same Brief results; the conditional policy is used.
21. **Security review (opus, high)** found no critical issues. Fixed: oversized infer values making a finalize save fail forever, PII and instruction text in panel edits, the lock being taken after the stream started, unbounded rate-limit map, `/state` returning internal counters, onboarding agents callable through Mastra's own REST routes (now registered only when Studio is enabled), body size read in bytes, workflow bookkeeping parts leaking to the browser. Left open on purpose: multi-instance safety (the per-project lock is in-process; the record revision check backs it up but does not stop a losing turn from saving a Brief version, and panel edits do not bump the revision) and project ownership checks, both for the sign-in decision (D3) and the AWS step.
22. Known limits: fixed reply templates (finalize message, fallbacks) are English; "several products on one site" is not handled (the Brief holds one product); `support.ts` ignores words under 4 letters, so a negation can slip through the support check.

### 10.1 Batch 3b findings (2026-11-06, UI and exit checks 1 and 5)

23. **Check 1 failed, bar not loosened.** URL turn timed at the browser (Chrome via Playwright, `tests/e2e/check1-url-timing.mjs`, real hosted models, a throwaway project per site, container restarted per site so nothing is cached). Time from Send to the first Brief draft with a product: Headspace 10.8 s, Curology 15.7, Fi 17.6, Tractive 18.2 (under 20 s); Goodbudget 21.8, The Ordinary 21.6, Streaks 27.5, Strava 30.6 (over); YNAB and Monarch showed no draft in 90 s. 4 of 10 under 20 s, median of the 8 that answered 19.9 s. The checklist was visible in all 10 within 0.1 s. Time is dominated by the site read plus the extractor model, not the UI; the levers are a faster extractor tier for the first read, or showing the one-liner as soon as `briefFromSite` returns before the reply is worded. The two silent sites need a look (fetch stall with no timeout shorter than the 120 s gateway ceiling).
24. **Check 5 passed** (`tests/e2e/check5-ui.mjs`, 10 of 10): no horizontal scroll at 375 px (page, after a turn with a 100-character unbroken word, sheet open); sheet fits the viewport and the desktop panel is hidden; Esc closes the sheet and focus returns to the Brief button; keyboard-only send, chip tap (focus back in the input), inline edit open/cancel, Continue focusable; no running transition or animation under `prefers-reduced-motion`; a turn right after `docker compose restart db` shows a calm error and Try again works. The error took 35 s to appear in that run (database reconnect), still inside the gateway ceiling.
25. **Real bug found by the db-restart check, fixed:** the agents server exited when the database restarted, because the app's own `pg.Pool` had no `error` listener (an idle client dying is an unhandled event in Node). Mastra's own pools already handled it. A listener now logs the class only; after `docker compose restart db` the first turn returns a clean error and the next ones work with the server still up.
26. **Token clash in the theme:** `--color-muted` (#4a5878) is the muted text colour, so `bg-muted` paints dark. The status badges and the progress track used it and rendered as dark blobs; they now use `bg-mist` and `bg-line`. Use `bg-mist` for light muted surfaces.
27. Reviews: security (opus, high) on the render path found no sink (all untrusted text is a React text node, no HTML, markdown or data-built URLs); fixed the two low items (a malformed `/state` history now degrades instead of throwing; chips from the stream are limited to the payloads the Guide's code issues) and added tests for hostile chip, step, Brief and chat text. Accessibility review fixes: live region no longer re-announces every streamed token, contrast of the "Our guess" badge, progress track contrast, 44 px targets on mobile, inline edit error tied to the field.
28. Dev tooling added: `DEV_PROJECT_ID` (development only, validated) lets UI checks use throwaway project ids; `@playwright/test` is a dev dependency only (the production image has no Playwright and no `ai` package server-side); a production build returns 404 for `/onboarding` and for `/api/onboarding/*` (verified against the built default image).

### 10.2 Batch 3c findings (2026-11-06, first-draft latency)

29. **Profile (cold, 10 sites x 2, interleaved, cache reads bypassed; `tests/e2e/profile-stages.mjs`, gated by `PROFILE_STAGES=1`, refused when `DEPLOY_ENV=production`).** Medians: fetch 1.6 s, regex scan 0, detector call 0.7 s, extractor call 4.0 s (about 2.1k in, 1.3k out), quote check and merge 0, `suggestSources` 10.6 s (1.1 to 21.5 s; up to 2000 output tokens, 61% of the site read), `respond` 3.9 s (first token 0.4 s). `understand` is already skipped for a bare URL. The draft existed at 6.7 s (median) but the panel updated only after suggestions and reply: 8 of 20 under 20 s, median 21.2 s. Providers report no reasoning-token split, so the reasoning share is inferred from output size.
30. **Fix 1: draft first, suggestions later.** The workflow saves the draft (`persistDraft`, v1) and shows it at once; `suggestSources` then merges onto the LATEST version through `applySuggestionsLate`, filling only fields still `missing`, so a founder edit or confirmed field made meanwhile stays. `completeTurn` rebases its own save onto any newer version (`rebase`), keeps the stream open for the late result and sends a second `data-brief`. The route's per-project lock still returns 409 for a next message while the stream is open, so the founder's "next message before suggestions" is covered at the Brief level (tests) and not reachable from the UI. A site read is now two Brief versions (draft, then draft plus suggestions). Check 1 after this alone: 10 of 10 under 20 s, median 9.9 s (9.0 to 13.2).
31. **Fix 4: hard caps.** One shared 30 s budget for fetch and extraction (`limits.siteMs`), 20 s for suggestions (`limits.suggestMs`); an overrun is `needs_description` with reason `timeout` and a plain message. The abandoned call keeps running in the background (no abort signal yet), so its tokens are not counted. In the runs no site hit the cap.
32. **Fix 7: database timeouts** (`agents/src/db.ts`): 4 s to connect, 6 s per query, client and server side, on both the app pool and the Mastra store pool. A paused database held a turn for more than 100 s before; it now returns the calm error in 4.0 s and the next turn works after unpause. The 35 s of check 5 (restart) did not reproduce: a restart gave a reconnect in 5 to 6 s.
33. **Fix 2: suggester.** Measured on 4 briefs x 2 rounds per variant: default 7.6 s median and 2 of 8 unusable; cap 800 alone 7.4 s and 3 of 8 unusable; `reasoningEffort: low` 2.3 to 2.6 s and 8 of 8 usable. The suggester now uses cap 800 and low effort. The extractor and its model are unchanged.
34. **Real bug found by check 1:** a reply stream that failed made `pipeTo` abort the step writer, so the panel and fallback text never reached the browser (Goodbudget, no draft in 90 s). `preventAbort` fixes it, the draft panel is also sent before the reply is worded, and a test covers it.
35. **Final check 1** (same harness, cold): 9 of 10 under 20 s, median 5.9 s (4.8 to 12.2 s). The miss is Streaks: the extractor answered but the quote check rejected everything (`nothing_found`), 3 of 5 tries. That is extraction accuracy, not latency, and is open (the extractor was out of scope). `nothing_found` now uses the "could not read much" message.
36. Reviews (sonnet, medium): fixed a leaked pending-read entry, the late block turning a saved turn into an error, a version-append race (one rebase retry), a missing log when the draft event has a bad shape, no start when the budget is already spent, and server-side statement timeout. Left open: abort signals for abandoned calls, a visible notice when suggestions fail.
37. **Follow-up to 3c:** abort signals now reach `extract`, `suggestSources` and `respond`: they fire when a cap expires and when the run is cancelled (the route cancels the turn when the request closes; the site read cancels its own run). Only a signal pass-through was added to the extractor call; its prompt, model and settings are unchanged. When suggestions fail (model error, cap, or the read failing after the draft) the panel shows a status notice ("We couldn't suggest communities and keywords this time..."), carried as `notice` on the streamed panel. Not re-run since 3c: exit checks 2 to 5 (their evidence is from 3a and 3b).

## 11. Brick 4 findings (2026-11-07)

Findings from building the Evidence Ledger and Verifier (docs corrected in the same commits):

38. **D12 decided: `cohere.embed-v4:0` on Bedrock (`us-east-1`), 1024 dimensions, so `vector(1024)`.** Test through `@ai-sdk/amazon-bedrock`, synthetic EN/FR/DE/ES sentences: 8 themes, then 12 near-miss themes in opposite pairs ("too expensive" / "worth every cent"). Cross-language nearest match: 36 of 36 for every model (Cohere v4 at 1536: 35). Same meaning ranked above the opposite meaning in 144 pairs: Nova 2 144, Cohere v3 142, Cohere v4 142, Titan V2 139 (1024) and 140 (512). Time for 48 texts: Cohere about 1 s (96 texts per call), Titan 10 s and 50 s (one text per call, throttled), Nova 86 s (throttled). About 6.3k embedding tokens in total. Small and synthetic: re-run before production. The model id is `EMBED_MODEL`; changing the model or size means re-embedding.
39. **AWS access.** The first key was rejected as expired; after the founder refreshed it, all three candidates worked. Cohere's agreement showed `NOT_AVAILABLE` until first use and `AVAILABLE` afterwards. The embedder reads standard AWS environment variables. Still to do at the AWS step: a least-privilege IAM identity allowed only `bedrock:InvokeModel` on the chosen model, and confirm the Aurora pgvector version (the strict-order iterative scan needs 0.8 or later; local is 0.8.7).
40. **Provider facts** (`@ai-sdk/amazon-bedrock` 5.0.133): Cohere takes 96 texts per call and options `inputType` (`search_document` for stored text, `search_query` for searches), `outputDimension` (256, 512, 1024, 1536) and `truncate`; Titan and Nova take one text per call; Nova sizes are 256, 384, 1024, 3072.
41. **The output processor cannot see the structured object.** `processOutputResult` receives `result.text`, steps and messages, not `object`. The guard therefore reads the answer text and the message text parts, so a guarded agent must use `jsonPromptInjection` (the JSON is then the text). `verifyClaims` rejects unknown ids before the judge and is the second line. The guard is not attached to any agent yet; a caller must check `result.tripwire` and set the same project id in the request context (`ledgerProjectId`) that it passes to `verifyClaims`.
42. **Security review (opus, high) on the id-rejection path**: no way found for an unknown or cross-project id to reach a verified or downgraded claim. Fixed with tests: ids hidden behind JSON unicode escapes in the key and the id (the guard now also scans the decoded text and the parts joined together), a regex that took 17 s on a 300 KB crafted answer (now bounded, linear, and answers over 1 MB are blocked), NFKC normalisation turning full-width tag look-alikes back into real tags in the judge prompt (normalise first, then escape), and the claim's own text not being scanned for injection (a pattern hit now rejects the claim). The guard fails closed on a missing project id, a failed lookup, more than 200 ids, an unterminated id list, and malformed ids.
43. **SQL review**: a claim id saved in a different run was silently overwritten (now refused), `claim_evidence` keys now include the project (migration 0004), a re-save replaces every field and the evidence links, rows read from Postgres are validated, and a lookup with more than 500 ids throws instead of truncating (a dropped source would have looked like a missing span and rejected a real claim). The HNSW index knows nothing about projects, so a strict-order iterative scan is set for neighbour search; starvation could not be reproduced at test size.
44. **Left open on purpose** (silent-failure and TypeScript reviews): claims are saved in one go after all of them are judged, so a store error on claim N loses the judge spend of the earlier ones and a retry makes new claim ids; the judge runs one claim at a time (200 claims could take far longer than a run should); a total judge outage returns success with `counts.unverified` set, so callers must check it; tokens of a failed judge call are not counted; the pending-embedding list is global, not per project.
45. **Eval, one change per run, nothing tuned** (judge `ollama-cloud/nemotron-3-super`, family nvidia-nemotron; generators cheap and mid are gpt-oss; 20 claims; free models, no dollar cost). Deterministic outcomes, the 7 claims decided without the judge: 7 of 7 in both runs and in CI (25 of 25 with a scripted judge). Judge agreement with the labels, run 1: 10 of 13 (77%, Wilson 95% interval 50 to 92%), one judge failure left correctly `unverified`, two "supported" labels judged "unsupported". Run 2, after fixing fixtures and reporting (finding 46): 8 of 12 (67%, 39 to 86%); the misses are three "supported" judged "partial" and one "unsupported"; no judge failure. Both runs: 0 of 3 "unsupported" claims let through, 1 of 1 "partial" matched. The judge is stricter than the labels, which errs toward downgrading, not accepting. Tokens: run 1 5,394 in and 3,037 out, run 2 5,788 in and 3,383 out (about 480 in and 280 out per claim); 58 s and 33 s for 20 claims.
46. **Eval review (sonnet)**: fixed in the fixtures and the report, not in the judge: c15's quote had no subject (the label was not defensible from the quote alone), c20 duplicated c02 and its text told the judge it was an outage case, failure causes and judge reasons were not recorded, the scripted-outage claim was counted in the live agreement. Left open: the prompt's examples ("everyone" from one person, a place that does not match) resemble claims c06, c07 and c12, so agreement on those is optimistic; no evidence-order swap, no repeat runs, nothing generated by the cheap or mid models (self-preference untested); the labels were written by the assistant, not the founder; per-label counts are 8, 3 and 1. Treat the judge number as a first measurement only.
47. **Test timing under load.** At a machine load of about 15 on 22 cores, 2 to 4 unrelated root tests (waitlist dialog, home page, migrate script) timed out in the full run and passed alone and with `--maxWorkers=2` (162 of 162). This branch changes nothing outside `agents/` and `docs/`. The ledger's slow tests have explicit timeouts.
48. **Dev database**: an earlier timed-out run left 7 sources and 2 evidence rows under throwaway `test-ledger-*` project ids in the Compose database. They were not deleted (rule: ask first); the ledger tables are otherwise empty.

## 12. Brick 5 findings (2026-11-07)

Findings from building the Listener, batches 5a and 5b (replay source only). Numbers are from one run, nothing tuned (memory: accuracy deferred until paid models).

49. **The labelled sample is `docs/agents/g1-pilot-labels.csv`, not a file in `research/g1-runs/`.** 64 Reddit threads (finance 8, language 18, skincare 18, pet 20), labels P1 39, P2 6, No 19, all from `my_label_P1_P2_No` (the assistant's). `YOUR_LABEL` is empty in all 64 rows, and the seven `label_sheet.csv` files in g1-runs (616 rows) have both label columns empty. So every precision and recall figure below is against the assistant's labels, not the founder's. Section 3.1 was corrected.
50. **None of the 64 labelled threads has a saved page or search result** in g1-runs (0 of 64 by Reddit id, against 40 saved pages and 634 saved results). The classifier was therefore measured on the title only, with no thread text. This understates what the classifier sees in a real run and cannot test the quote-as-span path on labelled data.
51. **Page dates and search snippets.** 43 of 54 saved pages carry relative age text ("3 days ago"); only 44 of 1,081 search snippets carry any date. The pre-fetch gate therefore rests on the Reddit-id estimate: 12 (id, date) anchor pairs are committed in `reddit-anchors.ts` (numbers only, derived from 33 dated threads of 2026-11-03). They cover about 2015-11 and 2026-10-04 to 2026-11-03; ids outside the range have an unknown age, are kept, and are counted as `ageUnknown`. The anchors must be refreshed for any run in a later month.
52. **Replay on the saved runs (counts only, clock 2026-11-04, four niche Briefs).** Hits 32, 8, 25, 27; dropped as stale before fetch 30, 7, 17, 25; pages read 1, 0, 0, 0; saved pages missing for the rest (`notFound` 0, 1, 6, 0). The saved data is old (the research found 3 of 19 threads under 14 days), and most search hits have no saved page. Replay proves the mechanics; it cannot say anything about fresh demand (G1 stays open).
53. **Classifier (S01), cheap tier `ollama-cloud/gpt-oss:20b`, 64 titles, title only, assistant labels.** P1+P2 vs No: TP 42, FP 7, FN 3, TN 11 (63 answered, 1 fallback); precision 0.857 (Wilson 95% 0.733 to 0.929), recall 0.933 (0.821 to 0.977). P1 vs rest: precision 0.838 (0.689 to 0.923), recall 0.795 (0.645 to 0.892). Confusion (label to prediction): P1 31/5/3 (P1/P2/No), P2 4 to P1 and 2 to P2, No 2 to P1, 5 to P2, 11 to No. Tokens 33,673 in and 18,465 out for 64 calls (about 526 in and 289 out each, mostly hidden reasoning), 52 s with 4 in parallel. Free models report no dollar cost. n is small and the labels are not the founder's: read this as a first measurement.
54. **Deviations from the brief, decided while building.** (a) `UNIQUE(project_id, source, external_id)`, not `(source, external_id)`: one thread can matter to two projects. (b) The run key and job key use the window length (14d) and the hour bucket, not the absolute window start: a finished run moves the start, so a second fire in the same hour would otherwise get a new key. (c) `NEAR_DUP_BITS` is 6, not 3: measured on 55-word synthetic posts, one-word edits differ by 4 to 5 bits and unrelated posts by about 30. (d) The cross-community spread rule of the viral filter is unit-tested but not wired (the run passes 1 community); comments and score are. (e) The replay part of the eval uses a scripted classifier, so no stored post text goes to a model; only the 64 titles do.
55. **Mastra schedules (1.82, not beta; the split-worker deployment is beta and is not used).** Delivery is best-effort: an occurrence can be skipped, and a retried publish can reach the engine twice with the same run id. `mastra.schedules.get` needs the normalised id `schedule_<slug>` for workflow schedules (bare ids resolve only for agents), and `create` throws on an existing id. Idempotency is therefore ours: run key, claimed in the database, plus a lease with an attempt number. No schedule is created at boot; `ensureListenerSchedule` is called by whoever finalises a Brief (5c).
56. **Near-duplicate lookup scans the project's posts** (`bit_count` of the XOR of two hashes): fine at thousands of posts; the fix is banded hash columns with an index. The exact URL check is indexed.
57. **Reviews (sonnet medium, opus high), fixed with a test each, migration 0006 and commit `78fba20`.** Silent failures: a run was `done` although queries or fetches had failed (window advanced past lost work); a failed job counted as finished on a re-fire; a throw in a step left the run `running` and leaked its state; one bad row or page crashed the run and the resume crash-looped. Now: failures make the run `failed` (resumable, window does not advance), a failed job is retried, per-hit and per-post errors are counted and isolated. Database: finishing a run had no ownership check after a lease takeover (now an attempt number plus lease renewal between jobs and posts), missing indexes, a whole-project scan for exact URLs. Security (no cross-project leak found): look-alike Cyrillic and Greek letters and synonym phrases dodged the injection scan (the scan now folds them; this also tightens the Brief path, all adversarial fixtures still pass), control characters around a tag defeated the delimiter escape, NFKC ran before any size cap, a one-character quote became evidence (minimum 8), a broken post starved newer ones (3 tries, then left alone), embedding was blocked by or billed over another project's backlog (`pendingEmbeddings` and `embedPending` now take a project id), replay followed symlinks and read unbounded files, schedule ids collided, and spend of failed or retried calls was not counted.
58. **Left open on purpose.** The budget is per attempt, so a resumed run does not carry the crashed attempt's tokens. Posts dropped as stale-after-fetch, late negatives or near-duplicates are not stored, so each run reads them again (page budget, not a model budget). Evidence is written before the signal (a crash between them leaves an orphan evidence row; the retry reuses it by content hash). Anyone holding the internal token can start `listenerRun` for any project id through Mastra's workflow routes (finding 6 and 21 apply); a daily run cap (24 by default) limits the cost, ownership checks wait for D3. A damaged cache row or replay file is treated as a miss and skipped without a count. Hosted free models report no usage on some calls, so tokens fall back to a 4-characters-per-token estimate (finding 17).
59. **What is left for 5c.** Linkup adapter (plan B) with the job key sent as its idempotency key and the terms answer first; free open API adapters (Hacker News, Bluesky, Mastodon) and the feed adapter after their terms checks; live page fetch through the existing fetch layer with retry and throttle; the free rule-score pre-filter before S01 with weights from founder labels; a classifier re-measure on the founder's labels and on paid models; dollar pricing per run; wiring `ensureListenerSchedule` into Brief finalise; banded near-duplicate hashes.
