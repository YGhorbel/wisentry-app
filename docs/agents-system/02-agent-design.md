# Agentic system: agent design and communication

Status: design draft, no code. Written 2026-11-05. Component ids (O02, D04, X01...) are from `agent-longlist-v2.md`. Costs and thresholds marked *(guess)* are untested starting points.

## 1. Choosing the form of each component

The long list calls everything an "agent", but its own notes say many Tier 1 entries are services or workflow steps. Each component gets exactly one form:

| Form | Choose it when | Mastra primitive | Examples |
|---|---|---|---|
| **Service** | A function can decide it | Plain TypeScript module, or a custom processor | Evidence Ledger (X01), Community Rules Cache (X02), cost quote (P07), freshness gate (S16), dedup (S15), source adapters (P13) |
| **Workflow** | The steps are known, order matters, retries and approvals are needed | `createWorkflow` with typed steps | Listener (D04), site read, Brief finalisation, report assembly (R01) |
| **Agent step** | One bounded model task with a typed output | `Agent` run as a workflow step with `structuredOutput`, no tools | Intent classifier (S01), claim extractor, section writer |
| **Tool-using agent** | The model must choose among a few actions | `Agent` with narrow tools and `maxSteps` | Insight modes needing evidence search (I10). The Onboarding Guide was planned here and is built as a workflow with no-tool agent steps (see 5.1) |
| **Supervisor** | Several specialists, order unknown, measured benefit | `Agent` with an `agents` map and delegation hooks | Not used in the first slice |

Decision test, in order: (1) can code decide it? Service. (2) Are the steps known? Workflow. (3) Is it one model call with a typed answer? Agent step. (4) Does the model need to pick tools? Tool-using agent. (5) Only then consider a supervisor, and only with an eval showing it beats the workflow.

## 2. Agent card (the contract every agent must fill in)

| Field | Content |
|---|---|
| Job | One sentence. If it needs "and", split it. |
| Form | From section 1 |
| Input | Zod schema; which fields come from the run envelope |
| Output | Zod schema; never free text that code must parse |
| Tools | Name, side effects (none in Tier 1), who approves |
| Context | What it sees: Brief snapshot, evidence ids, N messages. What it must not see |
| Model tier | Cheap / mid / strong (section 4) |
| Guards | Input and output processors |
| Budget | `maxSteps`, timeout, token cap per call, run cap |
| Evidence rule | What it must cite, and what counts as "observed / inferred / hypothesised" |
| Eval | Deterministic checks, judge scorer, golden dataset, pass bar |
| Failure behaviour | What the user sees if it fails; whether the workflow continues without it |

## 3. Shared data contracts

Agents never pass prose to each other. They pass these objects (names are working names; final zod schemas are written in each brick).

| Object | Key fields | Written by | Read by |
|---|---|---|---|
| **Brief** (versioned) | product, one-liner, audience guess, problem, competitors, target communities, keywords, negative keywords, languages, countries, objective, `fieldStatus` per field (observed / inferred / missing / confirmed: observed = read off the page with a verified quote, inferred = model guess, confirmed = the user said yes), version, `createdBy` | O02, Onboarding Guide, user edits | Everything |
| **Post** (normalised) | id, source, url, text hash, language, region tag, `posted_at`, `first_seen_at`, thread type | Listener | S16, S01, S15 |
| **Signal** | post id, label (request / complaint / switching / question / other), intent strength, fit-to-Brief flag, one-line reason | S01 | S15, I10, Q01 |
| **EvidenceRecord** (ledger row) | id, claim id, source url, quote span, date, language, confidence, `kind` (observed / inferred / hypothesised), counter-evidence link, sample size | X01 via the Verifier | Reports, chat, drafts |
| **Claim** | text, evidence ids, strength, caveats, status (verified / downgraded / rejected) | Insight modes, then Verifier | R01 |
| **Insight** | type (segment, objection, demand, competitor), claims, confidence | I10 | R01, I18 |
| **Experiment** | hypothesis, audience, channel, metric, decision rule, linked claims | I18 | R01 |
| **Report** | sections, claims, gaps list, Brief version, run id, cost | R01 | UI |
| **LeadCard / DraftCard** (experimental) | link, score, reasons / draft, rules checked, status | Q01, E01 | Inbox |
| **RunRecord** | run id, workflow, quote, spent, status, steps | Cost service | UI, evals |

### 3.1 The evidence rule (the spine of the system)

1. An agent produces **claims**, each pointing at evidence ids that already exist in the ledger. It cannot invent an id.
2. The **Verifier** checks every claim before anything downstream uses it:
   - deterministic: the quoted span exists in the stored source text; the date is inside the window; there are enough independent sources (threshold per claim type) *(guess: 3 distinct threads or authors)*;
   - judged (small, different-provider model, only on what passed the deterministic checks): does the evidence actually support the wording?
3. Outcome per claim: **verified**, **downgraded** (wording weakened or label changed to inferred / hypothesised), or **rejected** (dropped and counted in the report's gaps list).
4. Reports and chat read claims only through the ledger. Whatever is not in the ledger cannot be said.

## 4. Model tiers and cost posture

Use a function-valued `model` so tier and plan are one place. Verify exact model ids with the Mastra provider registry at install time; do not copy ids from docs.

| Tier | Job types | Guidance |
|---|---|---|
| Cheap (small, fast) | Guardrail checks, intent classification, field extraction, onboarding turns, chip generation, claim-support judging on pre-checked claims | Default for anything with a typed output and a short input |
| Mid | Insight modes, draft writing, section drafts | Use when synthesis across many items is needed |
| Strong | Final report synthesis, hard contradictions, Brief inference when the site is unclear | Once per report, not per item |

Before production the tiers map to hosted test models (Ollama Cloud, OpenRouter, Gemini) and embeddings come from AWS; see `01-architecture.md` section 6.4. Rules: the judge uses a **different provider** than the generator; every tier has a fallback entry; classification and extraction results are cached by content hash; embeddings are computed once per post.

Budget framing from the roadmap: Linkup is about $9.6 a month per project and the AI plus hosting allowance is about $3.4 a month at a 70% margin on a $49 price (G3 draft, unverified). That is a very tight AI budget, so **the cost service quotes every run and the architecture assumes cheap-model-first**. Per-run caps are proposed in `04-build-order.md` and must be replaced by measured numbers after brick 2.

## 5. First-slice agent cards

Only the first slice is specified in depth. See section 6 for everything else.

### 5.1 O01 Onboarding Guide

Specified in `03-onboarding-experience.md` (chat design, panel, cost controls, hand-off). As built in brick 3: workflow `onboardingTurn` (steps `prepare`, `complete`) with three **no-tool** cheap-tier agents: `understand` (structured: `intent`, `briefPatch`), `respond` (streamed plain text) and `infer` (structured, finalize only). Code decides the next question (planner), applies patches (founder statements become `confirmed`, each backed by the founder's words or dropped), builds the chips from templates, and enforces caps. Brief and the onboarding record are the only state. Source: `agents/src/onboarding/`.

### 5.2 O02 Brief Builder and Maintainer

| Field | Content |
|---|---|
| Job | Turn a URL or a description into a Brief, keep it current, suggest sources |
| Form | Workflow `briefFromSite`: normalise URL -> fetch (plain HTTP first; the optional fetch layer only if JavaScript-heavy sites fail the eval; cached by URL hash) -> clean text (strip scripts, cap length) -> **injection check** -> extraction agent step -> merge into Brief with `fieldStatus` -> source suggestions step |
| Extraction agent | Cheap tier, **no tools**, input is site text inside delimiters, output is the Brief schema with a `confidence` and a `quote` per field. Anything not on the page is `missing`, not guessed. |
| Value support | Every observed value must be backed by its own evidence, deterministically (`support.ts`): free text inside or mostly covered by its quote, countries named in the quote, keywords on the page, names inside the quote. Unsupported items are dropped; a field with none left is `missing`. Cost: recall (see `04-build-order.md` 9.1) |
| Context decisions | One pass over at most 12k characters (about 3k tokens), page last after a stable system prompt: well below where lost-in-the-middle matters, and the position check in 9.1 shows no clustering of errors, so no chunking, masking or partitioning (skills `context-degradation` and `context-optimization` consulted, nothing adopted). Skills that changed the design: `project-development` (tie each value to its evidence, stages with saved intermediate outputs), `evaluation` and `advanced-evaluation` (deterministic check first, judge second and from another family, evidence before verdict, raw and adjusted reported together) |
| Inference step | Separate, only on `finalize`: fills `missing` fields from context and labels them `inferred` (never `confirmed`) |
| Source suggestions | Candidate communities and keywords, plus negative keywords for ambiguous words (finding 2 in the roadmap: "Mint", "streak", "budget") |
| Guards | `UnicodeNormalizer`, `PromptInjectionDetector` on fetched text; size cap |
| Fetch rules | User-supplied URL: http/https on ports 80/443 only, no credentials in the URL; every hop (max 3 redirects) is DNS-resolved and rejected if any address is private, loopback, link-local or metadata; the vetted IP is the one connected to; `robots.txt` obeyed; 3 MB and 10 s caps; HTML only. Cleaned text (not raw HTML) is cached 24 h by URL hash. Hidden text (CSS-hidden, `aria-hidden`, scripts, JSON-LD, nav) and invisible characters are removed before any model sees the page |
| Injection layers | (1) cleaner removes hidden carriers; (2) deterministic pattern scan blocks obvious attacks before any model call; (3) `PromptInjectionDetector` (strict, fail-closed) on a different provider; (4) extraction agent has no tools and a schema that only allows observed / missing; (5) every `observed` quote must be a substring of the cleaned page, else the field becomes `missing` and is counted as an invented-field attempt |
| Failure | Typed result `needs_description` with a reason (fetch failure, `js_shell`, `empty_page`, `injection_suspected`, `extraction_failed`, `nothing_found`): ask the user for a one-line description; never block; unexpected errors (database down) are not hidden, the run fails |
| Eval | 20 real B2C sites: field accuracy against hand-written Briefs (computed only on pages that fetched and produced a Brief; fetch-failure rate and the JS-shell list reported separately, since they decide whether a render fetcher is ever needed); zero invented fields; injection fixture pages (`agents/fixtures/adversarial/`, committed). Scoring is reported twice on the same outputs, raw and adjusted: keywords are checked against the whole page (suggester guesses are not extraction), the one-liner is judged for support and non-contradiction, not paraphrase match; `--replay` re-scores stored extractions without calling the extractor |

### 5.3 X01 Evidence Ledger and P02 Verifier

| Field | Content |
|---|---|
| Job | Store and validate every claim's evidence |
| Form | Service (ledger tables + functions) and a `verifyClaims` workflow step. A custom output processor can block any agent answer that cites an unknown evidence id. |
| Deterministic checks | Span exists in stored text, date in window, distinct-source count, language tag present, duplicate-thread collapse, stale-data flag |
| Judge | Cheap different-provider model, only on pre-checked claims; output `supported | partial | unsupported` + reason |
| Also owns | Community rules check, disclosure and compliance checks for drafts (E05, E06, E14 merged into P02), run when drafts exist |
| Failure | If the judge fails, claims stay `unverified` and are excluded from the report, not silently accepted |
| As built (brick 4) | `agents/src/ledger/`: `schema.ts`, `store.ts` (memory and Postgres, project-scoped), `checks.ts`, `judge.ts`, `verify.ts` (the `verifyClaims` service and its workflow step), `guard.ts` (output processor), `embed.ts`. Order: claim-text injection scan, unknown ids (reject, no judge), per-evidence span, language, window and injection checks, thread collapse, source threshold and staleness (downgrades), then the judge on what survived. A downgrade steps `kind` (observed, inferred, hypothesised) and `strength` (strong, moderate, weak) down once each. Thresholds (guess): demand, objection and segment 3 distinct threads, competitor and fact 1; stale after 180 days |
| Context decisions | The judge sees the claim and the surviving quotes only, inside `<claim>` and `<evidence id>` blocks that cannot be closed from inside (NFKC first, then escaped); no Brief, no other claims, no history. Reason is written before the verdict and the ids it relied on are checked against the ids it was given. Skills consulted: `advanced-evaluation` and `evaluation` (deterministic first, judge second from another family, evidence before verdict, numbers reported with intervals), `context-degradation` (quotes are poisoned context: scanned, delimited), `tool-design` (the guard's error messages carry no ids). Nothing changed after an eval; the judge prompt was not tuned |

### 5.4 D04 Listener

| Field | Content |
|---|---|
| Job | Collect fresh public posts for a project and normalise them |
| Form | Workflow on a schedule: build queries from the Brief (D03) -> source adapter fetch (Linkup in plan B, flag 2b) -> URL filter and dedup -> age estimate and freshness gate (S16) -> fetch page with one retry -> normalise + language/region tag -> classify (S01) -> dedup and cluster (S15) -> write posts, signals, evidence |
| Agent steps | One classifier (S01, one structured call replacing four passes), cheap tier, no tools |
| Source adapter | One small interface; adding or dropping a route never touches the agents (P13). Adapters: `replay` (saved runs, used for tests and CI), free open APIs, Linkup (plan B), official APIs once approved, and the optional fetch layer for feeds and permitted pages. Platforms that restrict scraping are never fetched by a scraper (`01-architecture.md` 6.5, `04-build-order.md` 3.1) |
| Schedule | Only the Listener runs on a schedule; everything else runs on demand. Scheduled fires can be skipped or duplicated, so every step is idempotent |
| Budget | Quote per run; broad "explore" scans have their own budget |
| Failure | A blocked page is counted and skipped; a failed source falls back through the adapter; the user sees "x of y pages read" |
| Eval | Labelled post sample (G1 labels) for classifier precision and recall; freshness report per run |
| As built (brick 5, batches 5a and 5b) | `agents/src/listener/`: `post.ts` (Post, Signal, ids), `normalise.ts`, `sources/` (adapter interface, `replay` adapter over saved runs, read only, symlinks and files over 5 MB skipped), `query.ts` (D03), `freshness.ts` (S16), `dedup.ts` (S15), `collect.ts`, `classifier.ts` (S01), `classify-write.ts`, `budget.ts` (cheap P07), `run.ts`, `workflow.ts` (`listenerRun`: steps claim, collect, classify, finish; steps pass ids and numbers only), `schedule.ts` (P15). Tables in migrations 0005 and 0006. Order per hit: negatives and self-promotion, freshness before fetch, known thread, fetch (one retry, charged), freshness from page text, normalise, near-duplicate, ledger source and post row. Run status: `done`, `cancelled` (budget, 401/402, no queries), `failed` (a step threw or any failure counter is set; the window does not advance and the same hour resumes it). A run is claimed by key (project, queries, window length, hour) with a lease and an attempt number; a stale attempt cannot write. Daily cap 24 runs per project. Brick 5c part 1: `sources/linkup.ts` (one adapter per source type: forum, community, review, news), `sources/domains.ts` and `config/source-domains.json` (allow-list with source type and terms status; only `internal_test_only` or `ok` are queried), `src/linkup/` (fixed-host client, rate limit, error mapping, price table, cost estimate). Every paid HTTP call is quoted in dollars (`LISTENER_MAX_USD`, default 0.50 per run) before it is sent; counters are also kept per source (`key@adapter id`). Company enrichment of Brief competitors: `src/enrich/`. Not built: free APIs and feeds, permitted-page fetch, rule pre-filter, schedule wiring (parts 2 to 4). |
| Status | Plan B has a known freshness gap (36 threads, no fresh request). Mark the lead output experimental; the report chain still gets demand evidence from it |

**S01 Intent and Fit Classifier, as built.** One structured call per post, cheap tier, no tools, `maxSteps: 1`, `temperature: 0`, 600 output tokens, 20 s. Output `reason` (written first), `label` (request, switching, complaint, question, other), `intentStrength`, `fit`, `quote`. Context: a stable system prompt, then `<brief>` (problem, audience, up to 10 keywords) and `<post>` (title and up to 4,000 characters), NFKC-normalised, control characters removed, then literal `<post`/`<brief` tags defanged. Guards: pattern scan of title and text before the call (a hit never reaches the model), no model-based detector (same layers as the Verifier), scan of `reason` and `quote` after it, and the quote must be at least 8 characters and a real span of the stored text before it becomes evidence. Cached per project by `sha256(text hash, fit hash, model, prompt version "s01-v1")`; a failing post is retried at most 3 times. The model's answer is never evidence by itself and a rule score is never evidence. Skills consulted: `context-degradation` (post text is poisoned context: scanned, delimited), `context-optimization` (stable prefix, post last, cache by content hash), `tool-design` (no tools; typed errors carry no text), `evaluation` and `advanced-evaluation` (labelled sample, intervals, nothing tuned), `project-development` (cheap model first, cost quote before every call). Measured: finding 53.

**S15 Signal and Lead Deduplicator, as built.** Layers in order: unique key `(project, source, external id)` with insert-or-ignore; known thread skipped before any fetch; same URL hash; 64-bit simhash over 3-word shingles within 6 bits (guess, measured in finding 54); viral filter (500 comments, 5,000 score, or 3 communities; guesses; viral posts are stored and marked, not classified). Self-promotion and Brief negative keywords are dropped by rule name.

**S16 Freshness Gatekeeper, as built.** Age from, in order: the source date, page text in the first 2,000 characters ("N days ago", "2y ago", "Mar 4, 2025", ISO date; relative to the fetch time), the Reddit-id estimate (12 committed anchors; outside the range: unknown). The clock is injected. Stale posts (older than the window, at most 14 days) are dropped before the fetch when the age is known from the hit or the id; unknown ages are kept and counted. For non-Reddit sources a search snippet may carry an absolute date (`absoluteDate`): it gates before the fetch, the page text decides after. An unknown age expires from `first_seen_at`; only 1 to 4% of Linkup results carried any date (finding 73). The window starts at the last finished run's end, so a skipped fire widens the next one.

### 5.5 I10 Insight Agent (modes)

| Field | Content |
|---|---|
| Job | Turn signals and evidence into claims: audience segments, objections, demand, competitor complaints, a digest |
| Form | **One workflow per mode** (`explore`, `validate`, `objections`, `segments`, `digest`), each calling a narrow agent step. The product brief says to start with an explicit workflow and adopt multi-agent patterns only where they help. |
| Tools | Read-only: `searchEvidence` (semantic + filters), `getSignals`, `getBrief`. No network tools. |
| Output | `Claim[]` with evidence ids; never prose-only |
| Budget | Item cap per mode; the cost quote is shown before an `explore` run |
| Eval | Judge scorer on groundedness; deterministic check that every claim cites ledger ids; golden Briefs with expected segments |
| Gate for a supervisor | Adopt specialists (Audience, Voice-of-customer, Market, GTM) only if an A/B experiment on the golden set shows better groundedness at similar cost |
| As built (brick 6) | `agents/src/insights/`. Workflows `insightSegments` and `insightObjections` (steps `start`, `themes`, `quotes`, `generate`, `finish`) and `insightExplore` (step `quote` shows the cost quote and **suspends**; it runs only after `resume({ approve: true })`, `approve: false` ends the run `cancelled` with `quote_declined`, then step `explore`). Segments and objections use no-tool agents on themes and quotes prepared in code; only explore has tools. Tools (`tools.ts`): `searchEvidence` (query by meaning when an embedder exists, filters language, window, kind; at most 20), `getSignals` (ids and labels, no post text), `getBrief`; schemas are strict and have no project field, the project is read from the request context (`ledgerProjectId`) and a missing project returns `no_project` before any store call. Every agent has `RunBudgetGuard` before each model step and `EvidenceIdGuard` (citation required, fail closed) on its answer; a blocked answer is dropped whole (gap `guard_blocked`). `runMode` (`run.ts`) sends every draft claim through `verifyClaims`: verified and downgraded become `Insight` rows (migration 0007 `insight_runs`, `insight_themes`, `insights`), rejected, unverified and invalid ones become gaps. A draft of a type the mode may not ship (segments: segment, objections: objection, explore: demand, segment, objection, competitor) is a gap `wrong_claim_type`, never re-typed. Caps (guesses, recorded in each run's quote): segments 120 items and 40 model calls, objections 80 and 40, explore 150 and 30 with at most 4 agent steps; 300 embedded texts. Models: modes on `mid`, labels and quote picks on `cheap`, Verifier judge from another family (`assertVerifierIndependent`, checked at boot). Registered only when `INSIGHTS_ENABLED=1`; the agents themselves only for Studio. |
| Context decisions (brick 6) | Mode agents see the Brief fields that are filled (with their status), then `<theme>` blocks of at most 5 short `<quote id>` blocks, never raw posts or full threads; ids, not text, travel between steps. Stored text is NFKC-normalised, stripped of control characters and has any literal quote/theme/brief/evidence/claim tag broken before it is placed in a block; a stored quote that trips the injection scan is dropped from the candidates and never shown to a model. Skills consulted: `context-optimization` (ids and short delimited quotes instead of full posts; the run budget is per run and rides in the request context), `context-degradation` (quotes are poisoned context: scanned, delimited, labels and picks scanned again), `tool-design` (three read-only tools, descriptions say what is returned and that it is data, typed errors carry no data), `multi-agent-patterns` (the supervisor gate: no A/B experiment has been run, so no supervisor and no specialists), `evaluation` and `advanced-evaluation` (deterministic checks first, the Verifier second, groundedness judged by a third family on shipped claims only), `project-development` (cheap model first, quote before a run). Nothing was changed after an eval. |

**I01 Theme Clusterer, as built.** Code first: mutual k-nearest-neighbour graph (k 5) over the stored vectors, an edge needs cosine of at least 0.60 (a guess from the D12 separation, `INSIGHT_CLUSTER_MIN_SIM`), connected components of at least 3 rows, at most 8 clusters (largest first, ties by id, stable). Neighbours come from `LedgerStore.nearestToEvidence`, which compares a row with the others by its own stored vector, so no vector leaves Postgres and nothing is re-embedded; pending rows are embedded by `embedPending` within the run's embedding allowance. Without an embedder, without allowance or without any cluster the mode runs on the filtered items in one block and counts `clusteringSkipped`; clustering is never guessed. Model part: one cheap-tier call per cluster, no tools, sees at most 8 quotes of 160 characters in `<quote id>` blocks and nothing else; output `reason`, `label` (at most 6 words, clipped to 60), `usedEvidenceIds`; the evidence-id guard runs on it, the label and reason are scanned for injection, a cited id outside the theme drops the label. A dropped label leaves the theme unlabelled (counted by rule), never fails the run. The label is data afterwards and is never evidence.

**I05 Quote Miner, as built.** Code shortlists the 8 most central quotes of a theme (mean similarity to the rest of the cluster), one per thread first. One cheap no-tool call picks up to 5 by id with a few exact words each. A pick is kept only if its id was shortlisted, it is not injected, and its words (after `normalizeForQuote`, at least 8 characters) are inside that stored quote; what is returned is the stored quote, never the model's wording. Model failure, a budget refusal, a guard trip, a fallback answer or no usable pick fall back to the first 3 shortlisted in code and say why (`fallback`).

### 5.6 R01 Evidence Report Builder

| Field | Content |
|---|---|
| Job | Assemble the six-section report from verified claims |
| Form | Built as one orchestrator function (`agents/src/report/run.ts`, see `04` item 101): gather verified claims -> capped gap-fill for thin sections -> audience map and demand and objections in parallel (geography and experiments are named gaps until bricks 9 and 10) -> executive insight from what shipped -> contradiction pass -> gaps list -> final read-through as an edit list (strong tier, once) |
| Rule | A section agent receives only verified claims plus their evidence; it cannot add facts. Missing sections render as named gaps, not filler |
| Output | `Report` object; the evidence explorer is a view over the ledger, not generated text |
| Streaming | Section-by-section progress as `data-workflow` parts so the UI fills in live |
| Eval | Every sentence maps to a claim id (deterministic); judge for clarity; human spot check in the pilot |

## 6. All Tier 1 components mapped to a form

| Id | Component | Form | Primitive notes |
|---|---|---|---|
| D03 | Query Builder | Service | Builds queries from the Brief and negative keywords |
| D04 | Listener | Workflow | Section 5.4 (absorbs D10, D14, D15 as adapters / steps) |
| E01 | Reply, DM and Comment Drafter | Agent step (mid) | Experimental; reads LeadCard + rules; output goes to P02 |
| I01 | Theme Clusterer | Workflow step | Embeddings + clustering in code, one labelling call |
| I05 | Quote Miner | Service + small agent step | Picks quotes by id from the ledger, never rewrites them |
| I10 | Insight Agent | Workflows per mode | Section 5.5 |
| I13 | Market Comparer (Country Opportunity) | Workflow | Needs X03 and region tags; blocked on the statistics terms check |
| I18 | Experiment Suggester | Agent step (mid) | Hypothesis (observed basis checked like a sentence, plus a suggested change), audience (a shipped segment claim), channel and metric from closed lists, decision rule made by code from a table; up to three per report, citing shipped claims only (`04` item 104) |
| O01 | Onboarding Guide | Workflow with no-tool agent steps | `03-onboarding-experience.md` |
| O02 | Brief Builder and Maintainer | Workflow | Section 5.2 |
| P01 | Orchestrator | Service | A tool launcher with a quote, not a fixed chain (review) |
| P02 | Verifier and Claim Auditor | Service + workflow step + processor | Section 5.3 |
| P07 | Cost and Quota Controller | Service | Quotes, caps, model routing function; authoritative usage table fed by provider-reported tokens (`01-architecture.md` 6.4 rule 8) |
| P08 | Eval and Feedback | Scorers + datasets + feedback table | Mastra evals and `addFeedback`; feedback triage is a small agent step |
| P09 | Memory Manager | Service | Thread lifecycle, retention; Mastra `Memory` for chat only |
| P10 | Approval Gate and Queue | Workflow suspend/resume + table | One approval inbox for Brief versions and drafts |
| P11 | Privacy Guard | Service + processors | Hashing, expiry, consent, data requests; `PIIDetector` |
| P12 | Injection Shield | Processors | `PromptInjectionDetector` + normaliser + delimiters |
| P13 | Source Failover Manager | Service | Adapter interface (effort S) |
| P15 | Run Scheduler | Mastra schedules | Listener only |
| Q01 | Lead Scorer | Agent step (cheap) | ICP fit + pre-filter; experimental |
| Q07 | Thread Reader | Workflow step | Inside the Listener |
| Q10 | Sensitive-Content Filter | Processor + rules | Blocks health, minors, crisis content from lead use |
| R01 | Evidence Report Builder | Workflow | Section 5.6 |
| R03 | Alert Router | Service | App inbox and email only |
| S01 | Intent and Fit Classifier | Agent step (cheap) | One structured call |
| S15 | Signal and Lead Deduplicator | Service | URL and near-duplicate hash; viral filter |
| S16 | Freshness Gatekeeper | Service | Age from page text or Reddit-id estimate |
| X01 | Evidence Ledger | Service | Section 3.1 |
| X02 | Community Rules Cache | Service | Fetch, cache, refresh rules per community |
| X03 | Market Statistics Collector | Service | Blocked until the terms check |

Tier 2 and Tier 3 (46 components) follow the same decision test. Their forms are in the v2 long list; design them only when a brick reaches them. Parked components stay parked.

## 7. How the report chain communicates (example run)

```mermaid
sequenceDiagram
  participant U as Founder
  participant G as Guide (O01)
  participant B as briefFromSite (O02)
  participant L as Listener (D04)
  participant I as Insight modes (I10)
  participant V as Verifier (P02)
  participant E as Ledger (X01)
  participant R as Report (R01)
  U->>G: URL / answers
  G->>B: briefPatch (validated)
  B-->>G: Brief vN with field status
  U->>G: continue
  G->>B: finalize (infer missing, label inferred)
  B->>L: Brief vN + quote approved
  L->>E: posts, signals, evidence rows
  L->>I: signal ids
  I->>V: claims with evidence ids
  V->>E: verify, downgrade or reject
  E-->>R: verified claims only
  R-->>U: report sections stream in, gaps named
```

Notes: every arrow is a typed object or a database row. The Guide never talks to the Listener directly; the Brief and the run record connect them. If the Listener is slow, the report still builds from whatever verified evidence exists and names the gap.

## 8. Guardrail stack by agent type

| Agent type | Input processors | Output processors | Tools |
|---|---|---|---|
| Reads scraped text (extractor, classifier, Insight) | Normaliser, injection detector, size cap | Schema validation, evidence-id check | None, or read-only ledger search |
| Talks to the user (Guide, Insight chat) | Normaliser, injection detector, PII detector, token limiter | Moderation, schema validation | `updateBrief` (validated), `readSite` (workflow) |
| Writes drafts (E01) | Same as scraped-text agents | Verifier gate, rules and disclosure check | None; the user sends |
| Judges (Verifier, scorers) | Normaliser | Schema validation | None |

**Single-pass rule (P4, from career-ops).** A worker (a workflow step or an agent) runs once and returns. It never starts another workflow or agent and never calls a research skill. Only the Run Orchestrator starts workflows. A step that must wait for a person suspends with `{gate, detail, resume}`.

Fail mode: guardrail model errors default to fail-open in Mastra; set **strict (fail-closed)** for the injection detector on any agent that reads scraped text. Handle the tripwire in every caller with a safe user-facing message.

## 9. Evals and quality gates

Order: deterministic checks, then a judge from a different provider, then humans in the pilot.

| Target | Deterministic checks | Judge scorer | Dataset | Bar *(guess)* |
|---|---|---|---|---|
| Brief extraction | Fields present, no field without a quote, schema valid | Faithfulness to page | 20 sites, 5 adversarial pages | 0 invented fields; 85% field accuracy |
| Onboarding turn | Valid schema, chips count, no question for an already-confirmed field, asks at most one question | Tone and helpfulness (binary) | 15 scripted conversations, incl. "continue" at turn 1 | 100% schema; 0 repeated questions |
| Intent classifier | Label set valid | None needed; compare to labels | G1 labelled sample | Precision first; agree on a bar after labelling |
| Claims | Every claim cites ledger ids; spans exist | Support level | Golden Briefs | 0 unsupported claims shipped |
| Report | Every sentence maps to a claim id; gaps listed | Clarity, actionability | 5 golden projects | Reviewed manually in the pilot |

Process per change: one change at a time (prompt, model or tool), run `runEvals` on the fixed dataset, compare to the recorded baseline, gate merges in CI on a required `passed` verdict. Add failing production traces to the datasets. Live scorers sample a small share of production runs. User thumbs are stored as feedback against the trace.

## 10. Testing without paying for models

Services and schemas are tested with plain unit tests. Workflows are tested with fake agents (a fixed structured answer per step), as the waitlist service is tested with fakes (`JoinDeps`). Only the eval suite calls real models, and it is run on demand and in CI on a small fixed set.

## 11. Context-engineering skills: which to use where

The 18 skills from [Agent-Skills-for-Context-Engineering](https://github.com/muratcankoylan/Agent-Skills-for-Context-Engineering) (MIT) are installed for the people and coding agents that design and build this system (user-level `~/.claude/skills/`, installed 2026-11-05). They are design and build aids, not runtime dependencies: nothing in the product imports them. Use the Mastra skills for how to do something in Mastra and these skills for why and how much context to give a model. When a skill and the `01` to `04` docs disagree, the docs win until we change them on purpose.

### 11.1 Use now

| Skill | Use it for | Where it applies here |
|---|---|---|
| `project-development` | Is an LLM the right primitive, pipeline shape, token and cost estimates, single vs multi-agent at project level | Every brick's brainstorm; the form test in section 1; the budgets in `04-build-order.md` section 5 |
| `context-fundamentals` | Shared vocabulary: what is in a context window and why quality beats quantity | Filling the "Context" field of each agent card (section 2); onboarding a new contributor |
| `context-optimization` | Context budgeting, masking old tool output, prefix and cache layout, retrieval scoping | Section 4 cost posture; `03-onboarding-experience.md` section 5; Insight modes passing evidence ids instead of full posts |
| `context-degradation` | Diagnosing lost-in-the-middle, context poisoning, clashing evidence | Insight modes over many posts; the report's contradiction pass; why scraped text is delimited and checked (poisoning) |
| `tool-design` | Tool descriptions, schemas, response formats, error messages, tool consolidation | `readSite`, `searchEvidence`, `getSignals`, `getBrief`; the later MCP surface |
| `multi-agent-patterns` | Whether and how to split into several agents: isolation, handoffs, supervisor vs swarm | The gate for adopting a supervisor in `I10` (section 5.5); implementation then uses `mastra-multi-agent` |
| `evaluation` | Deterministic checks, regression suites, quality gates, baselines | Section 9 and the CI gate in brick 1 and brick 8 |
| `advanced-evaluation` | LLM-as-judge design, bias mitigation, pairwise comparison, rubric calibration | The Verifier's support judge, the tone judge, report clarity; why the judge is a different provider |
| `harness-engineering` | Control surfaces for autonomous loops: what may be edited, logs, rollback, approval boundaries | The approval inbox (P10), the eval-driven build loop, and any coding agent that works on a brick |
| `long-horizon-prompting` | Writing launch prompts for long autonomous or parallel agent runs | Briefing parallel build sessions for bricks that can run side by side (`04-build-order.md` section 3) |

### 11.2 Use later

| Skill | Trigger | Where it applies here |
|---|---|---|
| `memory-systems` | Cross-session memory, entity tracking, temporal validity | Insight Chat (I20), Memory Manager (P09) growth, Knowledge Graph Builder (R13). The first slice keeps state in the Brief and the ledger, not in model memory |
| `context-compression` | Long sessions need summaries and handoffs | Long Insight chat threads and long Listener runs once they exist. Onboarding avoids it by never replaying history |
| `filesystem-context` | File-backed scratchpads and tool-output offloading | Mainly the build workflow (coding agents). In the product, large tool output goes to Postgres and the agent gets ids |
| `self-improvement-loops` | A loop that mines failures and proposes bounded edits to prompts or workflows | Eval & Feedback (P08) after enough labelled data exists; never an unbounded self-edit |
| `hosted-agents` | Background or sandboxed agent infrastructure | The AWS step, if report runs outgrow one process |
| `bdi-mental-states` | Belief-desire-intention modelling | Phase 3 scenario and simulation ideas in the product brief, not before |

### 11.3 Not used

| Skill | Why not |
|---|---|
| `self-managed-context` | The model rewriting its own live context conflicts with the design rule that code runs the conversation and the database holds the truth |
| `latent-briefing` | Needs access to model KV caches and self-hosted models; we use hosted APIs |

### 11.4 How to apply them

1. In each brick's brainstorm and plan (`04-build-order.md` section 1), name which of these skills were consulted and what they changed.
2. Record context decisions in the agent card: what the agent sees, what it must not see, and the token budget.
3. After a skill suggests a change, prove it with the eval harness (one change at a time) before keeping it.
4. Some skills ship reference notes and example scripts. Treat the scripts as examples to read, not code to copy into the product.
