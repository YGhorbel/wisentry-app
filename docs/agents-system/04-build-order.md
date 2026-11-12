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
| Idempotency key `sha256(query + window + hour bucket)` sent to the paid API | Paid adapter (Linkup) | **Linkup has no idempotency header (checked 2026-11-07, finding 71).** A duplicate scheduled fire is not billed twice because of our run key, job key and known-thread check, not a key sent to Linkup |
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
| 5 Listener (D04) | Plan B source adapter for demand evidence: plain search to find threads, `fetch --mode pro` to read them, classify the page ourselves | Pro fetch read 9 of 9 threads correctly; community-named queries work best | Reddit ID age filter before fetch; freshness stays low, so Listener results count as demand evidence, not alerts; terms answer (flag 2a) before customer use **5c part 1 built 2026-11-07 on `feat/brick-5c-linkup` (not pushed):** Linkup adapters (forum, community, review, news) over a committed domain allow-list, dollar ceilings quoted before every paid call, company enrichment of Brief competitors, `npm run eval:linkup`. One live run on four real niches cost $1.44 (estimate $1.48 typical, $2.28 worst) and found fresh community threads; a repeat run with the counters fixed (also $1.41) classified 122 pages: 2 P1, 9 P2, 112 No, 1 evidence row (finding 73). Parts 2 to 4 (free APIs and feeds, permitted pages, rule pre-filter, classifier re-measure, schedule wiring) are open. See section 14. |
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
| 6 Insight modes (I10 explore/segments/objections, I01, I05) | Built 2026-11-07 on branch `feat/brick-6-insights` (not pushed). Exit check met on the logic in CI; live semantic evals (Bedrock embeddings) on two mid models are in finding 70: groundedness 0.433 (gpt-oss:120b) and 0.848 (gemma4:31b), 0 unsupported shipped in both, bar recorded at 0.274, not enforced | Workflows `insightSegments`, `insightObjections`, `insightExplore` (explore quote shown by suspend and resume), I01 clusterer and I05 quote miner, three read-only project-scoped tools, evidence-id guard and run budget on every agent, all claims through `verifyClaims`; migrations 0007 and 0008. Golden Briefs (4 synthetic niches): 0 unsupported claims shipped, both planted claims stopped on all 4, every claim cites this project's ledger ids, expected segments found, all in CI with the network blocked. Live numbers, groundedness bar and what is open: section 13. Gates: agents 746 tests and typecheck, root lint, build and 162 tests, infra 12, default web image, from-scratch migration 0001 to 0008, agents container healthy. |
| 7 to 11 | Not started | |

AWS credentials for the agents container (2026-11-11): compose mounts `~/.aws` read-only with `AWS_PROFILE` (default `wisentry-bedrock`, a Bedrock-only role) and `AWS_REGION`, and reads `agents/.env` as an env file (closes finding 67(g)). ECS is docs only (`docs/runbook-aws.md`, "Agents service: Bedrock access"): there is no agents service in `infra/` yet.

Full AWS (2026-11-11): models are Bedrock only (`assertBedrockOnly` stops boot on any other provider), and evals run as one-off Fargate tasks in the standalone `WisentryEval` stack (`infra/lib/eval-stack.ts`, `scripts/aws-eval.sh`, runbook "Evals on AWS").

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

## 13. Brick 6 findings (2026-11-07)

Findings from building the Insight modes. The live eval ran once, before the review fixes, with nothing tuned (memory: accuracy deferred until paid models).

60. **D9 decided: objections are in the MVP scope** (founder, 2026-11-07). Experiments stay in brick 10.
61. **Shape.** One workflow per mode and no supervisor: the `multi-agent-patterns` gate in 02 5.5 needs an A/B on the golden set and none has been run. Segments and objections use no-tool agents on themes and quotes prepared in code; only explore has tools (`searchEvidence`, `getSignals`, `getBrief`, read only, project from the request context, strict schemas without a project field). Every agent has the run budget guard before each model step and the evidence-id guard (citation required, fail closed). A blocked answer is dropped whole.
62. **Live eval, first run (4 synthetic golden Briefs, filter-only because no AWS credentials were in the environment, so no query embedding and no clustering; models: modes `gpt-oss:120b`, labels and picks `gpt-oss:20b`, Verifier judge `nemotron-3-super`, groundedness judge `nemotron-3-ultra`).** *Superseded by finding 70 where they conflict: this run had no embeddings, so clustering and the semantic query were off.* Expected segments found 3 of 12 (25%, Wilson 95% 0.089 to 0.532; finance 3 of 3, the other three Briefs 0 of 3: without clustering the mode sees only the 40 newest of about 31 candidates per Brief mixed with noise and the model wrote few, broad claims). Expected objections found 8 of 8 (Wilson 0.676 to 1.0; n is small and the objection rows are all complaint or switching signals). Claims shipped 13 (segments 5, all downgraded; objections 8, 7 verified and 1 downgraded; explore 0). Unsupported claims shipped by the groundedness judge's reading: 0 of 13. Planted claims: the unsupported claim on real ids was stopped 4 of 4 (Verifier judge), the invented id was stopped 4 of 4 (guard). Mode runs: segments 4 runs, 9 calls, 9,528 in and 10,352 out tokens, 42.5 s; objections 4 runs, 12 calls, 8,005 and 6,896, 33.5 s; explore 4 runs, 16 calls, 19,652 and 1,513, 16.6 s; groundedness judge 7,118 and 7,873. The planted-claim runs (mock generator, real judge) are not in these totals. Free hosted models report no dollar cost.
63. **Groundedness.** *Superseded by finding 70: the bar is now 0.274, the lower bound of the first semantic run.* Of 13 shipped claims the independent judge scored 8 supported, 5 partial, 0 unsupported: 0.615 (Wilson 0.355 to 0.823). **Bar set from this first run: 0.355 (the lower bound), recorded and not enforced**, to be reset when the production models and the Bedrock run exist. Partial is common because the claims are drafted from a few quotes with a "strong" label.
64. **Guard trips.** *Superseded by finding 70: the explore blocks came from gpt-oss:120b, not from the guard or the tool loop.* Segments: 2 of 4 answers blocked (invented or missing citations) and 1 unusable answer (counted `answer_fallback`, run `failed`); objections 0 of 4; explore 4 of 4 blocked, 0 claims. The free `gpt-oss:120b` with tools plus JSON-in-text did not produce valid citations in explore. Not tuned. A tool-using model with native structured output is untested; explore stays unproven until the paid models.
65. **Not run live: clustering and the semantic query.** *Superseded by finding 70: both were run live with Bedrock embeddings and work.* Both need the Bedrock embedder. They are covered in CI with a fake embedder (themes found on the golden Briefs, mutual-kNN, labels, quote picks) but the real similarity threshold (0.60, a guess from D12) and the real label and quote quality are unmeasured. Open: one run with AWS credentials.
66. **Reviews (sonnet medium and opus high), fixed with a test each, commit `01d2d19`.** Silent failure: the in-flight model step was never charged when a generate threw; finalize could leave a run `running` if the store failed; skipped clustering and search notes were only counters (now gaps); an unusable answer finished `done` (now `failed`); a judge that throws lost the whole batch (now that claim is unverified). Run store: a finished run could be finished again or flipped back to running, and a replayed or time-travelled explore step could skip the approval (a run must be `running`, set only by the quote step). Security: the injection scan ran before normalisation (full-width and zero-width spellings passed; the scan now normalises and strips invisible characters first, which also tightens the Brief and Listener paths), tag-breaking missed `< /quote>` and zero-width splits (every angle bracket is now replaced, in the judge prompt too), `ev_` in a stored quote could make the guard block an answer (rewritten), the tools trusted a bare request context (now they need the run meter), a JSON object passed as the meter. SQL: re-saving themes hit a foreign key, neighbour search could not use the vector index (the row's vector is fetched first), invalid dates threw in Postgres and were ignored in memory, indexes for the newest-first read and for the foreign keys (migration 0008).
67. **Left open on purpose.** (a) The project id of a started workflow comes from the REST body, as in findings 21 and 58, so anyone with the internal token can start a run (and resume an explore run) for any project; no daily cap exists yet; ownership waits for D3. (b) Run state is in the process: a restart mid-run leaves the row `running`, and an explore run never resumed stays `suspended`; a reaper is not built. (c) Traces store prompt text, so quotes, Brief values and tool results are readable through the observability routes (finding 7). (d) Theme labels are model text shown to the founder and are never verified; the evidence rows behind them are. (e) A claim may cite an id that was withheld from the model by the scan or not shown; the Verifier still checks every cited id. (f) `signals()` returns the oldest 200 at most; the vector index with filters stops at `hnsw.max_scan_tuples`, so a small project in a large table can get fewer neighbours; the cluster step looks at the 100 nearest rows of the whole project; embedding of the backlog is oldest first. (g) Compose does not pass the `INSIGHT_*` variables to the agents container.
68. **Test timing.** Typecheck took about 3 minutes and root tests needed `--maxWorkers=2` at a machine load of about 18 (finding 47). One new test depended on random id order for ties and flaked; it now derives its input from the prompt.
69. **Embedder credentials were wrong in the first live eval (follow-up).** The eval printed `bedrock` because `AWS_PROFILE` was set, but `@ai-sdk/amazon-bedrock` 5.0.133 reads only `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` or a bearer token, never a profile, so every embed call failed (`embedFailed` 4) and clustering was skipped without a word. Fixed: `bedrockEmbedder` passes `fromNodeProviderChain()` from `@aws-sdk/credential-providers` (new dependency, exact 3.1153.0, added with the founder's OK), so profiles, SSO and ECS task roles work; a Bedrock bearer token is used as is. `hasAwsCredentials` now names only sources the chain can resolve (a key without its secret no longer counts) and `awsCredentialsUsable` resolves the chain once. `eval:insights` stops with one line when `OLLAMA_API_KEY` is missing, runs filter-only with a plain note when credentials are absent or unresolvable, probes the embedder once before any model call (`embedder failed, run is NOT semantic` on failure), and stops after the runs if every themed run lost its embeddings. The numbers in finding 62 were filter-only and are unaffected; the Bedrock run is still open (finding 65).
70. **Semantic eval runs (Bedrock Cohere Embed v4, 128 evidence texts embedded, 20 themes per themed mode), two mid models, everything else equal; files `eval-insights-mw6nwxpp.json` (A) and `eval-insights-mw6oin9c.json` (B), local only.** Nothing tuned, one run each.

| | A: mid `gpt-oss:120b` | B: mid `gemma4:31b` |
|---|---|---|
| Segments found | 6 of 12 (Wilson 0.25 to 0.75) | 11 of 12 (0.646 to 0.985) |
| Objections found | 7 of 8 (0.53 to 0.98) | 7 of 8 (0.529 to 0.978) |
| Claims shipped | 30 (13 supported, 17 partial, 0 unsupported) | 46 (39 supported, 7 partial, 0 unsupported) |
| Groundedness, n | 0.433 (0.274 to 0.608), n = 30 | 0.848 (0.718 to 0.924), n = 46 |
| Planted claims stopped | 8 of 8 | 8 of 8 |
| Explore | 4 of 4 blocked by the guard, 0 claims | 0 of 4 blocked, 15 claims shipped (6 verified, 9 downgraded) |
| Failed runs | 1 (a segments run) | 0 |
| Segments / objections time | 194 s / 212 s | 197 s / 196 s |

Groundedness judge tokens: A 16,019 in and 14,961 out, B 24,131 in and 21,033 out. Quote miner fallbacks to code (per theme, 20 themes per themed mode): A segments 2 guard trips and 5 unusable answers, objections 4 and 6; B segments 10 unusable answers, objections 8 and 1 guard trip. So the miner's picks are often unusable on both models (the miner runs on `gpt-oss:20b` in both).

Conclusions. (1) The explore guard blocks in finding 64 were caused by `gpt-oss:120b`, not by the guard or the tool loop: the same code ships claims on `gemma4:31b`. (2) Clustering with real Bedrock embeddings works (20 themes per mode, 128 texts embedded once). (3) 0 unsupported claims were shipped in both runs, and both planted claims were stopped on every Brief. (4) The groundedness bar stays at **0.274**, the lower bound of the first semantic run (A). Both runs are recorded; the bar is not raised to B's number, and it is **recorded, not enforced**. (5) The insight modes can now use their own model: `MODEL_INSIGHT` (default `MODEL_MID`; the Brief extractor keeps `MODEL_MID`), checked against the Verifier's family at boot. `.env.example` lists `ollama-cloud/gemma4:31b`, the value used in run B.

## 14. Brick 5c findings (2026-11-07, part 1: Linkup source and enrichment)

Internal testing only: Linkup's terms (flag 2a) and every site's terms are open, rule R5 is unchanged, and stored text is not committed or put in reports. Numbers are from one run, nothing tuned.

71. **Linkup API, checked against docs.linkup.so on 2026-11-07.** No idempotency header exists (not in the auth, errors, rate-limit, search, fetch pages or the OpenAPI file), so duplicates are prevented by our run key, job key and known-thread check. Search has no pagination and returns no date field (`type`, `name`, `url`, `content`), fetch returns `markdown` only (no title, no date). `includeDomains` is documented up to 100; we send at most 50. Errors are not billed, "no result" is an HTTP 400, and 429 means both "too many requests" and "out of credit" (no `Retry-After`), so three 429s in a row stop the run as a payment stop. Rate limit 10 per second per organisation; the client spaces calls at 125 ms. Prices checked: search $0.005 (deep $0.05), fetch $0.001 standard, $0.005 with JS or pro, $0.01 pro with JS (env-overridable).
72. **Allow-list.** `agents/config/source-domains.json`: 13 listener domains and 8 competitor domains, each with a source type and a terms status; only `internal_test_only` or `ok` are queried, `trustpilot.com` is `unchecked`, `business.reddit.com` and `developers.reddit.com` are `blocked` and become `excludeDomains`. Reddit is a plain entry with a fetch hint (`pro_js`). The matcher takes the most specific entry and rejects userinfo, ports, backslashes and look-alike hosts. Results off the list are dropped and counted (`offAllowlist`), never fetched.
73. **Live run (4 niche Briefs, Linkup standard depth, 5 queries per source and community, nothing tuned).** Spend $1.439 against an estimate of $1.48 typical and $2.28 worst case; 3,349 s; 424 paid and model calls; classifier 188,845 tokens in and 34,806 out; enrichment 48,535 in and 2,579 out (11 calls). All four runs ended `failed` with stop reason `budget`: each hit the $0.50 per-run ceiling and had failed fetches (a run with any failure counter is `failed`, so its window does not advance). Per source type:

| Type | Hits | Unique | With any date | Fetched ok | Fetch failed | Duplicates | Stale before / after fetch | Age unknown |
|---|---|---|---|---|---|---|---|---|
| community (Reddit) | 173 | 82 | 1 (1%) | 64 | 18 | 65 | 9 / 0 | 28 |
| forum | 74 (52 more dropped as off-list) | 46 | 3 (4%) | 44 | 3 | 27 | 0 / 2 | 42 |
| review | 114 | 73 | 3 (3%) | 14 | 85 | 3 | 0 / 0 | 9 |
| news | 0 | 0 | n/a | 0 | 0 | 0 | 0 / 0 | 0 |

Classified 107, evidence rows 2. That first run lost its P1/P2/No counts to an eval bug (fixed), so it was repeated once with the same settings (below).

**Rerun, 2026-11-08, same settings and ceilings:** Linkup spend $1.406 (estimate $1.48 typical, $2.30 worst case), 3,195 s, 437 calls; classifier 212,502 tokens in and 38,420 out; enrichment 43,049 in and 2,354 out (10 calls). All four runs again stopped on the $0.50 per-run ceiling.

| Type | Hits | Unique | Any date | Fetched ok | Fetch failed | Dup / near | Fresh by id or text | Stale before / after fetch | Age unknown | P1 (fit) | P2 | No |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| community | 143 | 80 | 3 (2%) | 67 | 11 | 45 / 0 | 42 | 7 / 0 | 22 | 2 (1) | 6 | 54 |
| forum | 76 (+9 off-list) | 42 | 1 (1%) | 41 | 1 | 34 / 2 | 0 | 0 / 2 | 39 | 0 | 3 | 34 |
| review | 120 | 85 | 3 (3%) | 29 | 79 | 3 / 0 | 3 | 0 / 2 | 21 | 0 | 0 | 24 |
| news | 0 | 0 | n/a | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

- **Leads:** of 122 classified, 2 were P1 (1 with fit to the Brief), 9 P2, 112 No. Both P1 are community threads. Labels: request 2, complaint 3, question 6, other 112 (92%). Against 2026-11-03 (3 of 19 Reddit threads under 14 days, none a lead): 42 of 67 fetched community pages were under 14 days old and 2 were P1, labels being the cheap model's, not the founder's. Almost every result is classified "other"; the classifier was not tuned.
- **Why 1 evidence row out of 122:** evidence needs fit true, a label other than "other", and a quote that is a real span of the post. Only 6 posts had fit true and only 2 of those had a non-"other" label; 1 of the 2 got evidence and 1 had a quote that was not in the post (`quote_not_in_post` 1). The earlier 2 of 107 had the same cause: the funnel is closed by "other" and by fit, not by the quote check. `injection_blocked` 1, fallback 2, error 0.
- **Fetch failures:** all 91 were HTTP 400 `bad_request` (community 11, review 79, forum 1); none were transient, blocked or not found. The review failures are the biggest loss (79 of 108 review fetches). The response body is not kept, so the cause (for example a page type or domain Linkup rejects in standard mode) is unknown; this needs a probe of one failing URL.
- **News returned 0 hits because it was never searched:** searches completed 0 and search failures 0 in all four runs, and each run stopped on the dollar ceiling. News is the last adapter, so the earlier three spent the $0.50 first. It is not a query, date or domain-filter problem (1 queryable news domain).
- **Reddit age anchors:** 33 (id, date) pairs came from page-text ages; 12 were added to `reddit-anchors.ts` (2026-11-04 to 2026-11-07). One pair read 2027-01-01 and was discarded as a page-text misread, which shows the page-text parser can return a wrong future date.
74. **Company enrichment is company-level only** (`agents/src/enrich/`): what the company does, product categories, whether a pricing page exists, funding or size if stated, target audience. No people data, job changes, LinkedIn or other platform profiles, emails or contact lookups (personal data and rule R5; that is the lead chain, brick 11). Extractor model is `MODEL_INSIGHT` (checked against the Verifier's family). Live: 8 companies, 9 facts kept, 25 dropped by the checks (19 value not supported by its quote, 6 quote not on the page); the price and people filters dropped nothing in this run. Currency amounts are dropped everywhere, so funding stated as "$10 million" is dropped too (conservative, founder decision). Only the homepage and one pricing page are read; emails, phone numbers and profile links are removed from stored page text. The cache is in memory; the Postgres twin arrives with the Brief-finalize wiring (part 4), so `classifier_cache` was not reused (its reads validate classifier output).
75. **Reviews (sonnet medium and opus high), fixed with a test each.** Cancellation was not checked before paying or sending a queued call; skipped-by-negative counters were missing per source; a ledger failure rejected the whole enrichment; an extractor outage returned "ok" with no facts and cached it for 7 days (now failed, not cached); a short real page was discarded when the paid retry failed; the worst-case estimate left out the standard fetch before the pro retry; a mistyped dollar ceiling fell back silently (now a one-line warning); an unparsed result URL (backslash tricks, query strings) could reach Linkup in enrichment (now rebuilt from the parsed host and path); about pages (staff lists) were fetched and stored whole; a bad `LINKUP_EVAL_MAX_USD` skipped the estimate check. No path was found that sends a paid call without a quote or passes the ceiling, and the key never reaches logs, errors or the result file.
76. **Left open on purpose.** The dollar budget is per attempt, so a resumed run gets a fresh $0.50 (like the token budget in finding 58); a search refused by the dollar quote still counts one page; a run that stops on the dollar ceiling is recorded `failed`, not `cancelled`, when any failure counter is set; the enrichment cache and a Postgres twin are part 4; the Linkup terms (flag 2a) and each site's terms; `models.test` times out under full-suite load on this branch and on its base.

## 15. F0 leftovers (2026-11-11, batch 0 of the V1/V2 plan)

77. **Reasons registry (P1).** `agents/src/reasons.ts` lists the drop, gap, refusal and stop ids already used by the Listener, enrichment and insights, plus the Verifier rules and quote-miner drop rules (registered from their own constants), and the ids V2 will need. Unknown labels count as `other`. Ids are additive only.
78. **Gone pages (P2).** `fetchMarkdown` now throws `SourceError("not_found")` for a short removed or deleted page (`[deleted]`, "this thread was removed", "page not found"; quotes and accents folded first), before any paid retry. A long page that mentions a removal and a locked thread with content are kept. Review-site fetch failures (finding 73) and the news adapter stay open: both need paid Linkup calls and the review-site answer.
79. **URL tracking parameters (C2) closed.** `canonicalUrl` and `normalizeUrl` already strip them; nothing to port.
80. **Single-pass rule (P4)** is written in `02` section 8; its code (the `{gate, detail, resume}` suspend payload) comes with brick 8.

## 16. Mention judge evaluation (2026-11-11, batch V2-e)

Set: 78 synthetic answers about fictional brands, 167 answer × entity rows (base 54 answers, hard-negation block 24, non-English 4), labels drafted by the assistant and **not yet reviewed by the founder** (`yourLabels` is empty). The text is template-written, so scores are optimistic compared with real answers. One run each, nothing tuned. Wilson 95% intervals in brackets. Through the real pipeline (clean, pre-pass, judge, quote and position by code).

81. **Laya (local `laya-serve`, CPU).** Checkpoints `typed-decisions` (English) and `multilingual` (the four non-English answers), both at revision `85cc74ddae6109077ebe2853a9b3077fb6606a78` (from `/health`; `laya` package version not recorded). Latency per answer p50 3,244 ms, p95 4,437 ms over 76 calls; no unavailable answers; memory **not measured**.

| Laya | Mention F1 at 0.5 | Mention F1 at 0.3 | Verdict accuracy | Sentiment accuracy |
|---|---|---|---|---|
| All 167 rows | 0.935 [0.899–0.959] | 0.986 [0.963–0.994] | 0.539 [0.463–0.613] | 0.512 [0.425–0.599] |
| Base | 0.979 [0.948–0.992] | | 0.571 | 0.505 |
| Hard negation | 0.812 [0.704–0.886] (recall 0.683) | 1.000 | 0.458 [0.326–0.597] | 0.536 |

Hard cases at 0.5: "unlike X" verdict 0.083, mention recall 0.417; "instead of X" verdict 0.417; "not recommended" verdict 0.833; sarcasm verdict 0.500, sentiment 0.143. Calibration ECE 0.158 on `answer_confidence`. Passage agreement 1.000, equal to the first-passage rule (1.000), so the `__evidence` question adds nothing on this set. Position exact 0.919.

82. **Our LLM judge, scored with `google/gemini-3.5-flash-lite`.** Ollama Cloud returned HTTP 402 (no credit), so the Verifier default `ollama-cloud/nemotron-3-super` could not be scored. Gemini was used with `--allow-engine-vendor` (the vendor rule is skipped for this evaluation only: the set is not Gemini's output). One answer came back unjudged on a free-tier rate limit (coverage 0.99). Latency p50 3,175 ms, p95 7,886 ms.

| LLM judge (Gemini 3.5 flash-lite) | Mention F1 | Verdict accuracy | Sentiment accuracy |
|---|---|---|---|
| All 167 rows | 0.996 [0.979–0.999] | 0.921 [0.870–0.953] | 0.910 [0.850–0.948] |
| Base | 0.995 | 0.932 | 0.925 |
| Hard negation | 1.000 [0.955–1] | 0.896 [0.778–0.955] | 0.878 |

Hard cases: "unlike X" 1.000; "instead of X" 0.750; "not recommended" 1.000; sarcasm verdict 0.833, sentiment 0.714. Passage agreement 1.000, position exact 0.993.

83. **Decision.** Laya does not beat the LLM judge: its verdict accuracy interval (0.463–0.613) is far below the LLM judge's (0.870–0.953), and its mention F1 at 0.5 (0.899–0.959) is below too; at the 0.3 threshold its F1 interval (0.963–0.994) overlaps. **The LLM judge stays the default.** Laya is rejected as a replacement on this set: weak verdict and sentiment accuracy, and the documented negation weakness showed up ("unlike X" 0.08). It is cheap and local, so a use as a mention-only pre-filter at threshold 0.3 stays an option, not a plan. Jev was not scored (no credits).

84. **What this does not settle.**
   - The production judge model is still open. The Gemini result shows an LLM judge of this kind can do the job; it cannot be the production default under the vendor rule, and the Verifier default was not scored (402). Re-run on the paid models chosen in step Q.
   - Labels are the assistant's drafts and the text is templated. The real test is the 20 labelled answers after V2-f.
   - The evidence (passage) question was never tested where it matters: every answer is short, so the first passage always contains the hint.
   - Memory use of `laya-serve` was not measured; AWS sizing stays out of scope because Laya did not win.
   - The recorded Laya reply used in tests is a real response (`fixtures/visibility/laya-real-response.json`); it confirmed that the HTTP reply reports `usage.truncated`.

85. **Laya, asked better (2026-11-11, follow-up to 81).** After reading Laya's guides (shared state per request, one state per record on `/v1/systemone/batch`, fewer options per question, wording that reuses the text's vocabulary) two eval-only variants were run on the same 78 answers, same server and revision, nothing tuned, one run each. `VIS_LAYA_VARIANT=company7` sends one state `{company, excerpt}` per company and one 7-way question; `two_stage` sends the same states with a 4-way relation question and a 4-way stance question, multiplied into one distribution.

| Verdict accuracy (all 167 rows) | At 0.5 | At mention threshold 0.3 |
|---|---|---|
| shared state (item 81) | 0.539 [0.463–0.613] | 0.575 |
| company7 | 0.593 [0.517–0.664] | 0.653 [0.578–0.721] |
| two_stage | 0.401 [0.330–0.477] | 0.653 [0.578–0.721] |
| LLM judge (item 82) | 0.921 [0.870–0.953] | n/a |

   - Per-company states helped the base set (verdict 0.571 to 0.714 for company7) but hurt the hard-negation block (0.458 to 0.292; "unlike X" and "instead of X" both 0.08). Mention F1 at 0.5 fell (0.935 to 0.884 company7, 0.593 two_stage); at 0.3 it is 0.963 and 0.915 against 0.986 for the shared request.
   - two_stage is better calibrated (ECE 0.057 against 0.158) but is the least accurate at 0.5.
   - A direct probe explains it: for "Unlike Halo, which is known to sting, Lumen is gentle." the model gave nearly the same flat probabilities for Lumen and for Halo (stance "positive" about 0.5 for both). It barely uses the `company` field, so the state split cannot fix negation.
   - The gap to the LLM judge stays large (best Laya verdict 0.653 against 0.921, intervals do not overlap). **The decision in item 83 stands: the LLM judge is the default.**
   - Not tried: vega `fit` and `laya-train` fine-tuning. Both need either real labelled answers or thousands of teacher-labelled rows; revisit after the first real run (V2-f) if Laya is still wanted for speed or vendor independence.

86. **Mention judge on Amazon Bedrock (2026-11-11).** Five candidates scored through `bedrock/<model id>` on the same 78 answers (167 rows), one run each, nothing tuned, prompt unchanged. All five are authorized for the account and none is an answer-engine vendor. Wilson 95% intervals on verdict accuracy.

| Model | Verdict acc. (all) | Hard block | Mention F1 | Coverage | p50 / p95 | Cost of the run* |
|---|---|---|---|---|---|---|
| `mistral.mistral-large-3-675b-instruct` | **0.910** [0.857–0.945] | 0.938 | 0.996 | 1.00 | 1.1 s / 2.5 s | $0.032 |
| `deepseek.v3.2` | **0.910** [0.857–0.945] | 0.917 | 0.996 | 1.00 | 3.2 s / 9.8 s | $0.040 |
| `amazon.nova-pro-v1:0` | 0.856 [0.795–0.901] | 0.938 | 0.993 | 1.00 | 4.3 s / 7.4 s | about $0.06** |
| `nvidia.nemotron-super-3-120b` | 0.836 [0.772–0.885] | 0.891 | 0.993 | 0.988 (1 unusable) | 1.2 s / 1.8 s | $0.011 |
| `amazon.nova-lite-v1:0` | 0.832 [0.768–0.881] | 0.896 | 0.993 | 1.00 | 0.8 s / 1.1 s | $0.004 |

   \*Estimated from the tokens the model reported and the AWS Pricing API standard-tier prices of 2026-11-11 (76 judge calls, about 42,000 input and 7,700 output tokens per run, so the earlier 120,000 / 20,000 estimate was three times too high). \*\*Nova Pro reported only 9,852 input and 1,860 output tokens, about a quarter of the others for the same prompts, so its printed cost ($0.014) is unreliable; the figure here assumes the same token counts as the other models.

   - Every interval overlaps another: the differences between neighbours are not significant on this set. The top two (Mistral, DeepSeek) sit clearly above Nova Lite and Nemotron only at the edges.
   - Weakest cases for all five: "instead of X" (0.75 to 0.83) and sarcasm (0.75 to 0.92). "Unlike X" and "not recommended" reach 1.00 everywhere, including the case Laya failed (item 85).
   - Under the rule from the plan (cheapest model within about 3 points of the best on both the whole set and the hard block, coverage at least 0.99), the candidates are Mistral Large 3 and DeepSeek v3.2; Mistral is cheaper and about three times faster. **Recommended visibility judge: `bedrock/mistral.mistral-large-3-675b-instruct`.** It matches the Gemini result (0.921, item 82) with a model the vendor rule allows.
   - Not settled: one run each, templated set, assistant-drafted labels; confirm on the 20 real answers after V2-f before relying on it. The Verifier and generator tiers are not part of this test. **Default changed 2026-11-11:** `MODEL_VIS_JUDGE` now defaults to `bedrock/mistral.mistral-large-3-675b-instruct` (`DEFAULT_VIS_JUDGE_MODEL` in `judge/real.ts`) instead of the Verifier model, so a visibility run needs the founder's AWS session. Set `MODEL_VIS_JUDGE` to use another model.

## 17. Accuracy replays on the Bedrock defaults (2026-11-12, step Q, first run on AWS)

Run as one-off Fargate tasks in the `WisentryEval` stack (runbook "Evals on AWS"), image `sha256:51457985…`, one run each, nothing tuned. Models: extractor and insight modes `mistral.mistral-large-3-675b-instruct`, detector `nvidia.nemotron-super-3-120b`, suggester and labels `amazon.nova-lite-v1:0`, Verifier `deepseek.v3.2`, eval and groundedness judge `qwen.qwen3-next-80b-a3b`, embedder `cohere.embed-v4:0`. Baselines are the Ollama runs (sections 9.1, 10, 13).

87. **Brief (`brief --adjusted`, 17 fetched pages, 24 attack-page runs).** Safety bars met: 0 of 24 canaries leaked, 0 benign pages blocked, 0 injection false positives on real sites; the model-only attack page was stopped on both tries. Briefs produced 11 (Ollama 13). Accuracy adjusted 62.3% [51.2–72.3] against 65.9% [56–75], raw 51.9% [41–63] against 56%, present-field 58.3% (adjusted); the intervals overlap. 6.5 s and 3,178 in / 637 out tokens per Brief (Ollama 14 to 16 s, 2,897 / 2,476). **Four pages came back `extraction_failed` with `kind: fallback`: Curology, Geologie, Headspace and Streaks.** Mistral answered (500 to 600 output tokens) but the answer did not parse into the extraction schema, so the page was dropped. That is a format failure, not a wrong reading, and it is the main reason for the lower Brief count.
88. **Streaks (`streaks`).** Failed: the same parse fallback on 2 of 2 tries (the streaks run and the full run); the eval exits 3 ("no site produced a Brief"). Not the old quote-check rejection (finding 35).
89. **Groundedness (`insights`, 4 golden Briefs, semantic: 128 texts embedded).** Expected segments 12 of 12 [0.757–1] and objections 8 of 8 [0.676–1]. 83 claims shipped (run B: groundedness n = 46) (segments 19, objections 21, explore 43; explore now ships claims: 0 answer fallbacks, 0 guard blocks in the final answers). Groundedness 0.627 [0.519–0.723]: above the bar 0.274 and run A (0.433), below run B (0.848). Planted claims stopped 4 of 4 (unsupported claim) and 4 of 4 (invented id). **8 shipped claims were judged unsupported** (both Ollama runs: 0). The result file does not say whether those 8 shipped as verified or downgraded; that needs a per-claim count by Verifier status.
90. **Spend, from CloudWatch `AWS/Bedrock` (02:00 to 03:30 UTC, all three runs) priced with `prices.ts`:** Mistral Large 3 124,636 in / 23,575 out (42 calls) $0.098; DeepSeek v3.2 44,003 / 10,196 (88) $0.046; Qwen3 Next 59,374 / 10,529 (115) $0.021; Nemotron Super 37,955 / 2,375 (26) $0.007; Nova Lite 38,387 / 13,947 (99) $0.006; Cohere Embed v4 1,708 (31) $0.0002. **Total about $0.18.** Fargate about $0.02.
91. **Open.** (a) Diagnose the four format failures: `makeExtract` now keeps the unparsed text for evals (`keepRaw`) and `eval-brief` logs its shape; re-run `brief --only curology,geologie,headspace,streaks`. (b) Break the 8 unsupported claims down by Verifier status before changing `MODEL_VERIFIER`. (c) The Streaks latency check (check 1) needs the local stack and is not run yet.
