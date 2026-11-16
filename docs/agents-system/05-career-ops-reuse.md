# Reusing career-ops and the lead-gen reference for Wisentry

Written 2026-11-11. Inputs: the attached lead-gen architecture (`~/Downloads/leadgen-architecture.md`), `~/Yassine/career-ops` (v1.38.0, MIT), and what Wisentry has built on branches `feat/brick-1` to `feat/brick-5c-linkup` (`01`, `02`, `04` in this folder).

## 0. Summary

- **The reference describes a B2B lead machine** (company search, buying committee, email find and verify, send). Wisentry's core is a B2C **evidence report** made from public conversation. Only brick 11 (lead chain, experimental and blocked) has the same shape. Most of the reference maps onto Wisentry's lead chain, not its core.
- **career-ops is a single-user, file-based, CLI-driven tool**: Markdown prompt "modes" run by a coding CLI, with TSV and Markdown files as the source of truth. Wisentry is a multi-tenant Mastra server on Postgres. So importing career-ops code or modes wholesale would be wrong. The reference's "take as-is" list (gatekeeping, triage, approval, cost guardrails) already exists in Wisentry, built as typed services and workflows with tests. In most cases ours is stronger.
- **What is worth taking:** about ten patterns and three small parsers (section 2.3). Nothing from CV, apply, interview, LaTeX, job-board providers or the Go dashboard.
- **Architecture:** one deterministic orchestrator (a service, not an LLM planner), seven workflows, one tool-using agent (insight explore), and no nested agents. The missing pieces are the report (brick 7), the monitoring loop with trend scoring and alerts, the approval inbox, experiments, and hardening (section 4).

## 1. The attached resource

### 1.1 What it is

A 10-stage pipeline: planner, brief parser (diff, then confirm), discovery, liveness and triage gate, per-company dossier, contact finder, fit gate, outreach draft, send, and a monitor loop. The parent is the only planner, children run a single pass, and nothing nests. It assumes career-ops as the skeleton and Linkup for search, data and outreach.

### 1.2 Concepts, sorted by verdict for Wisentry

| Concept in the reference | Verdict | Why, and where it lands |
|---|---|---|
| Parent is the only planner; children are single-pass; no nested agents | **Adopt** (already a principle) | `01` principle 1 and the brick 6 decision "no supervisor, no specialists". Write the career-ops rule into `02` section 8 word for word: a worker never spawns workers and never calls a research skill. |
| Brief parser shows a diff, then stops for confirmation | **Adopt** (built) | Brief versions with `observed / inferred / confirmed` field status, plus the onboarding chips (bricks 2 and 3). |
| A cheap triage gate before expensive work | **Adopt** (built) | Freshness gate (S16) before fetch, rule pre-filter and cheap classifier (S01) before any mid or strong model. |
| A fixed query budget per entity (5 queries per company) | **Adopt** (built) | Run budget quoted before every paid call; `MAX_COMPETITORS = 5` and a 7-day cache in `enrich/company.ts`. |
| Read history before spending (`company-history.mjs`) | **Adopt** | Ledger lookup and enrichment cache before any Linkup call. Extend it to "evidence already in the ledger for this theme" before a gap-fill search in brick 7. |
| One reason vocabulary (`discard-reasons.yml`) | **Adopt** (new) | One registry of drop, gap and refusal reasons shared by Listener, enrichment, insights and report (section 2.3, P1). Today each module has its own typed reasons. |
| One join key (`normalizeCompany`) | **Adapt** | Wisentry joins on `projectId`, then on `source + external_id` for posts and on a canonical competitor host for companies. Add `competitorKey(host)` so the dossier, enrichment and objections join on the same key. |
| One file per concern (`pipeline.md`, `contacts.tsv`) | **Adapt** | One table per concern in Postgres. Files would break tenancy and concurrency. |
| Per-company dossier | **Adapt** | A **competitor dossier** is a *view* over ledger evidence (enrichment facts, objections that name the competitor, pricing complaints), not a new store. It feeds the report's competitor section. |
| `events.tsv` (funding, leadership, headcount) and a monitor that re-enters at triage | **Adapt** | `app.market_events` plus a scheduled Listener re-run that re-enters at freshness and dedup, diffs against the last run, and opens an inbox item when a theme moves (section 3, axis J). B2C events are mostly conversation shifts, not funding rounds. |
| Draft only, then approval through an inbox | **Adopt** the rule, **adapt** the mechanism | `01` principle 4. The mechanism is Mastra suspend/resume plus an `app.inbox_items` table (P10), not `agent-inbox.md`. |
| Persona templates and a voice guardrail for drafts | **Adapt later** | Brick 11 only (E01). The deterministic "banned phrases" list also helps report prose (section 2.3, P7). |
| An LLM planner mode that reads a free-text utterance | **Inspiration only** | Wisentry's entry points are the UI and a structured Brief, so planning is code: the orchestrator picks workflows from Brief state and run type. An LLM loop is used only where the model must choose (insight explore). |
| Firmographic company discovery as the first stage | **Reject for the core** | A B2C audience is people in communities, not companies. Discovery means communities, forums, review sites and queries (D03 plus the source suggester). |
| Contact finder, email verify, buying committee | **Reject for now** | This is personal data. R5 and the brick 11 block apply (people data needs a lawful basis in the EU and UK, plus a terms check). `enrich/company.ts` is company-level only on purpose. |
| Send through an API, sequences | **Reject** | Principle 4: nothing posts, DMs or emails on its own. The Send Executor (E08) stays blocked. |
| Files as canonical store, CLI as runtime | **Reject** | Multi-tenant SaaS. Postgres is the source of truth, and Mastra is the runtime. |

## 2. Audit of `~/Yassine/career-ops`

### 2.1 What it contains

| Area | Contents | Relevant to Wisentry? |
|---|---|---|
| `modes/*.md` (about 60 plus 20 locales) | Prompt files run by a coding CLI: `oferta` (A to H evaluation), `triage`, `deep`, `contacto`, `followup`, `reply-watch`, `patterns`, `scan`, `discover`, `intake`, `titles`, `agent-inbox`, `_shared` (scoring, spend tier, delegation rules), `_writing` (voice guardrail) | **Rules and protocols only.** The prompts are about jobs and CVs. |
| About 170 root `*.mjs` scripts | Scanner (`scan.mjs`, 5k lines), liveness, dedup and fingerprints, tracker merge, follow-up cadence, reply matching, company history, funding discovery, evals, PDF and LaTeX | A few pure functions; see 2.3. |
| `providers/` (about 90) | Job-board and ATS adapters, plus shared `_http`, `_ip-guard`, `_html-to-text` | **No.** Job boards are not a B2C source. The shared transport is weaker than our `brief/ssrf.ts` and `fetch.ts`. |
| `plugins/` | Plugin engine (manifest, `HOOK_KINDS`, key handling), Gmail, Notion, Apify | The manifest idea only (P8). |
| `lib/` | Directory lock, context budget, admission gate, reply proposals, date parsing | Patterns P3 and P5; the rest is file-system plumbing. |
| `templates/` | `discard-reasons.yml`, `states.yml`, portals config, CV templates, jurisdiction rules | `discard-reasons.yml` and `states.yml` as patterns. |
| `evals/`, `eval-golden.mjs` | Golden set, recorded fixtures replayed for $0 CI | Wisentry already does this (bricks 2, 5, 6). |
| `dashboard/` (Go TUI), `web/`, CV, apply, interview, LaTeX | | **No.** |

### 2.2 What Wisentry already has that covers career-ops

| career-ops piece | Wisentry equivalent (built) | Gap |
|---|---|---|
| `fingerprint-core.mjs` (cross-listing similarity) | `listener/dedup.ts`: 64-bit simhash on 3-word shingles plus a viral filter (S15) | None |
| `providers/_ip-guard.mjs` | `brief/ssrf.ts`, which also covers IPv6-embedded IPv4, NAT64, 6to4 and Teredo (finding 9) | None. Compare test cases once. |
| `liveness-core.mjs` | `linkup/fetch-page.ts` and `listener/freshness.ts` | Possibly closure-banner patterns (P2) |
| `modes/triage.md` and `pipeline.triage_threshold` | `listener/classifier.ts` plus a rule pre-filter | None |
| Spend tier (`_shared.md`) | `models.ts` `modelFor(tier)` plus family checks | None |
| Cost guardrail (single-pass subagents) | Run budget, `insights/budget-guard.ts`, `listener/budget.ts` | None. The written rule is P4. |
| `evaluation-cache.mjs` (facts with a TTL) | `brief/cache.ts` (24 h) and the enrichment cache (7 days) | None |
| `verify-cv-facts.mjs` (facts only from sources) | Ledger plus Verifier plus the evidence-id output processor (X01, P02) | None. Ours is stronger. |
| Untrusted-content directive and its coverage check | `brief/injection.ts`, delimiters, no-tool agents, the tripwire | P6 (a coverage test) |
| `agent-inbox.mjs`, `needs_confirmation` | Mastra suspend/resume (explore quote, brick 6) | Inbox table and UI (P10, brick 8) |
| `eval-golden.mjs` | Replay fixtures and CI with the network blocked | None |

### 2.3 What to take (patterns P, ports C)

Only patterns, unless a row says "port". A port copies a small pure function into TypeScript and keeps the MIT notice in a file header.

| # | From career-ops | Take | Into Wisentry | Brick |
|---|---|---|---|---|
| P1 | `templates/discard-reasons.yml` plus `analyze-patterns.mjs` | One canonical id list (`id`, `label`, `when`); counts per id; unknown labels reported as "other" and never merged; additive-only ids | `agents/src/reasons.ts`: drop reasons (stale, duplicate, viral, off-topic, blocked, injection), gap reasons (`guard_blocked`, `insufficient_evidence`), refusal reasons. Run stats count by id. | **Done 2026-11-11** (`agents/src/reasons.ts`), used by V2 and 7 |
| P2 | `liveness-core.mjs` closure and bot-challenge patterns | Normalise once (ASCII quotes, no diacritics), then match closure and challenge phrases; "unreadable" counts as its own verdict, never "live" | Compare with `fetch-page.ts`. Add missing patterns for removed or deleted threads ("[deleted]", "this thread was removed", locked) so a dead page is never evidence. | **Done 2026-11-11** (batch 0: `looksGone` in `fetch-page.ts`; a gone page throws `not_found` before any paid retry; a locked thread with content is kept) |
| P3 | `lib/admission-gate.mjs` | One function decides "does this item enter?" for every writer and returns skip counts by reason | Check `listener/collect.ts`. If enrichment and gap-fill admit evidence on their own paths, route them through one `admitEvidence()`. | 7 |
| P4 | `_shared.md` "Subagent delegation" and "Unattended runs" | Workers are single-pass; an unattended gate ends with one line `needs_confirmation: {gate} {detail} - {resume}` | `02` section 8 rule; the suspend payload of every workflow that waits is `{gate, detail, resume}`. | Doc now, code 8 |
| P5 | `lib/dir-lock.mjs` (one lock protocol) | One lock helper, not one per module | Postgres advisory lock per `projectId + workflow` (two scheduled fires never run the same project twice). | Monitor (J) |
| P6 | `validate-untrusted-content-coverage.mjs` | A test that every component reading outside text declares the untrusted-content marker | Test that every agent fed with posts or pages is no-tool or read-only and has the injection processor attached. | 8 |
| P7 | `_writing.md` Tier 1 and `voice-dna.md` banned list | Deterministic banned-phrase and pattern lint, run on generated prose | Report section prose and later E01 drafts. Code check after generation, not a prompt. | 7 |
| P8 | `plugins/_engine.mjs` manifest | Manifest per integration: id, needed env keys, kinds, validated at load | Source adapter metadata: id, domain type, terms status (flag 2a to 2c), price per call, freshness class. The orchestrator refuses an adapter whose terms status is not cleared for the run type. | 5c or 7 |
| P9 | `detect-reposts.mjs` (same identity on 2 or more distinct dates within a window) | Recurrence = distinct days, not raw count | Signal Radar: a theme counts as "recurring" only over distinct days and independent sources (product brief B). | Monitor (J) |
| P10 | `company-history.mjs` evidence card (read-only join per company) | A read-only aggregate per entity | Competitor dossier view (ledger facts plus objections naming it plus pricing complaints), with no new writes | 7 |
| C1 | `company-funded.mjs` `parseRssItems`, `extractFundingDetails` | **Port** the RSS/Atom parser and the funding-title extractor (pure) | Feed adapter (rung 3 in `04` 3.1) and market-shift events. Feed terms are checked per feed. | Monitor (J) |
| C2 | `url-key.mjs` `normalizeUrl` | **Port** only the tracking-parameter strip list, if the Listener's URL normalisation lacks one | `listener/normalise.ts` | **Closed 2026-11-11**: `canonicalUrl` (`listener/post.ts`) drops the whole query string and `normalizeUrl` (`brief/pipeline.ts`) strips `utm_*`, `fbclid`, `gclid`, `mc_eid`. Nothing to port. |
| C3 | `followup-cadence.mjs`, `reply-matcher.mjs`, `modes/reply-watch.md` categories | **Later**: cadence and reply classification | Brick 11 inbox, once it is unblocked | 11 |

**Do not take:** `scan.mjs` and `providers/` (job boards), the tracker and its merge (Markdown tables), `oferta` scoring blocks A to H (job fit), `contacto` (people search), `context-budget.mjs` (we budget in dollars per run and keep prompts small through snapshots), Gmail and Notion plugins, the Go dashboard, the CV, PDF and LaTeX code, interview prep, and the updater.

## 3. Wisentry by functional axis

Form rule (from `01` principle 1): **service** if code can decide; **workflow** if the steps are known; **agent step** (one structured, no-tool call) if a model must judge one thing; **autonomous agent** only if the model must choose its next action.

| Axis | Responsibility, output | Form | Status | From career-ops or the reference | Still to build | Depends on |
|---|---|---|---|---|---|---|
| A. Intake and Brief (O01, O02) | URL or sentence to a confirmed Brief version | Workflow plus 2 no-tool agent steps (understand, respond) and an extractor step | Built (bricks 2, 3) | Reference "diff, then confirm" is already there | Production auth (D3) | none |
| B. Source and query planning (D03, suggester) | Communities, domains, queries, negatives for a Brief | Service plus one cheap agent step (suggestions) | Built | Reference query rules (from lead-signal-listener) already in `04` 3.2 | Adapter manifest P8 | A |
| C. Collection (D04 Listener: adapters, S16, S15, S01) | Normalised, fresh, deduplicated, classified posts in the ledger | Workflow; classifier is a cheap agent step | Built, replay plus Linkup (5c) | P2, C2 | More adapters (HN, feeds, review sites after terms) | B, E |
| D. Enrichment (competitors) | Quote-checked company facts as ledger evidence | Workflow-like service plus one cheap no-tool extractor | Built (5c part 1) | P10 dossier view | `competitorKey` | A, E |
| E. Evidence Ledger and Verifier (X01, P02) | Evidence records; claim verdicts (verified, downgraded, rejected) | Service plus judge step plus output processor | Built (brick 4) | P1 reasons | none | none |
| F. Insight synthesis (I10, I01, I05) | Verified claims: segments, objections, explore answers | 3 workflows; segments and objections use no-tool steps; **explore is the only autonomous agent** (read-only tools, at most 4 steps) | Built (brick 6) | none | none | C, D, E |
| G. Report (R01) | Section-by-section report, gaps named, contradictions flagged | Workflow (parallel sections, each section one mid-tier step), gap-fill as capped searches | **Not built** (brick 7) | P3, P7, P10 | All of it, plus workspace UI | F, E |
| H. Experiments (I18) | 3 experiments with hypothesis, audience, channel, metric, decision rule, linked claims | One mid-tier agent step inside the report workflow | Not built (brick 10) | none | All | G |
| I. Country opportunity (I13, X03) | Ranked markets with stated data gaps | Workflow plus statistics collector service | **Blocked** (statistics terms) | none | All | C, terms |
| J. Monitoring and Signal Radar (P15 and new) | Scheduled re-collection; theme recurrence and growth; market events; alert items | Mastra schedule plus a workflow; trend scoring is code | Schedule helper built (brick 5); **built 2026-11-16 (step J, `04` item 117)**: themes, trend rules, diff, alerts, inbox, replay-only feeds | P5, P9, C1; reference monitor loop | Calibrate the bars and the theme threshold on real data; live feeds after terms | C, F, K |
| K. Approval inbox and alerts (P10, R03) | One inbox for Brief versions, quotes, alerts and drafts; email digest | Workflow suspend/resume plus a table plus a service | Suspend/resume used (brick 6); **table and UI not built** | P4 payload shape; reference approval step | Table, UI, email via SES (already used for the waitlist) | all |
| L. Lead chain, experimental (Q01, Q07, E01, X02, Q10) | Lead cards and reply drafts, never sent | Workflow with cheap scoring step and one mid drafting step through the Verifier | **Blocked** (fresh source, terms, privacy) | Reference fit gate, persona drafts; C3; P7 | All | C, E, K |
| M. Cross-cutting (P07, P11, P12, P08) | Quotes and monthly caps, privacy, injection shield, evals | Services plus processors plus scorers | Cheap versions built; hardening is brick 8 | P4, P6 | Monthly caps, deletion, trace redaction (finding 7), CI gate | all |

Only **one** axis needs an autonomous agent (F, explore). Every other model use is a single structured call inside a workflow.

## 4. Missing pieces

### 4.1 Not in career-ops and not built in Wisentry

1. **Report builder (R01) and workspace UI**: parallel sections, gap list, contradiction pass, evidence explorer, feedback (brick 7).
2. **Trend scoring over time**: per-theme counts by day and by independent source, growth rate, viral and small-sample flags (product brief B). It needs a `theme_observations` table keyed by project, theme and day. Themes from I01 must be stable across runs, so add a matching step from new clusters to existing themes by centroid similarity.
3. **Monitor diff and alert rules**: what counts as "moved" (for example, recurrence up by N distinct days or a new competitor complaint cluster), written as code rules with thresholds from measured data.
4. **Approval inbox (P10) and alert router (R03)**: table, UI, email digest.
5. **Experiments (I18).**
6. **Country statistics (X03)**: blocked on terms.
7. **Hardening (brick 8)**: monthly caps, deletion and data requests, trace privacy, CI gate.

### 4.2 Built, but needing real adaptation

- **I01 clusterer**: run-local today; it needs theme identity across runs for axis J.
- **Listener schedule**: idempotent per fire; it needs a per-project lock (P5) and a diff against the previous run.
- **Enrichment**: company facts are stored, but there is no join key or dossier view (P10, `competitorKey`).
- **Reason handling**: each module has its own reasons; unify them (P1) before the report shows them as gaps.

### 4.3 External integrations and data sources

| Need | Candidate | Status |
|---|---|---|
| Web search and page fetch | Linkup (search plus fetch, allow-list) | Built (5c); terms flag 2a open |
| Embeddings | Bedrock Cohere Embed v4 (1024) | Built (D12) |
| Community posts | Reddit, HN official APIs | Terms check (flags 2b, 2c); HN Algolia is the template |
| Review sites | App stores, Trustpilot-like sites, through Linkup or official APIs | Open question |
| News and launches | RSS/Atom feeds (C1) | Per-feed terms |
| Country statistics | Public statistics offices | Blocked (terms) |
| Email | SES (already used for the waitlist) | Available |
| Models | Hosted free test models now, paid later | Accuracy work deferred until paid models (memory note) |

### 4.3.1 Reverse Contact (checked 2026-11-11 against its pricing page, `docs.reversecontact.com/llms.txt` and `catalog.json`)

A B2B people and company data API (REST `api.reversecontact.com/v2`, TypeScript SDK, MCP server, OpenAPI with an `x-credits` cost per operation). The data is LinkedIn-derived (responses carry `linkedinUrl` and `media.licdn.com` images).

| Endpoint group | Cost | Use in Wisentry | Verdict |
|---|---|---|---|
| `/fetch/companies` (domain or page URL), `/fetch/companies/check` | 1 credit when found, check free | Axis D: structured competitor facts (industry, headcount, location) without a page fetch plus extraction | **Test first.** Company-level, so not personal data. Store as `inferred` evidence with the source named, never `observed`. |
| `/search/organizations`, `/count`, agentic company search | 1 per company, count free | Axis D: find competitors the Brief missed. Axis I: free counts as a rough proxy only | Maybe. Never shown as market size. |
| `/search/people/count` | Free | Persona size only when the persona is a job title (nurses, teachers). Most B2C audiences are not | Weak |
| People search, lookalike, agentic people search, `/enrich/persons`, `/fetch/persons` | 1 to 2 credits | Axis L contact finder (decision makers at retailers, partners or B2B2C buyers) | **Blocked** with brick 11 |
| `/contact/email`, `/contact/phone` | 3 and 20 credits, charged only when found | Axis L | **Blocked**: send rules (principle 4) and privacy |
| Live refresh, freshness check | 2 credits, check free | Axis J: job changes or headcount moves at competitors as market events | Later |

What fits our rules: a 404 or a page without a result is free; an uncertain match returns `null` with a confidence score (matching our "never guess a name" rule); per-operation prices in `x-credits` can feed the price table P07 quotes from, as Linkup's does.

Before relying on it:
1. **Licence:** Go, Plus and Max ($249, $449, $699 a month) cover the buyer's own team. Data shown to customers inside a product needs a **Platform** contract. Internal testing is fine on a plan or a $100 credit pack; any founder-facing use needs that contract.
2. **Source terms:** the data comes from LinkedIn, so it gets the same terms check as Linkup (flag 2a).
3. **Privacy:** their GDPR claim covers their own collection, not our processing. Person data needs our own lawful basis (P11), so people endpoints stay off until brick 11 is unblocked.
4. **Fit:** Wisentry's leads are anonymous community posters, and they can't be resolved to a profile. Reverse Contact helps only on the company side, and on B2B2C contacts later.

Next test (capped, company endpoints only): `/fetch/companies` on the competitors of the 4 niche Briefs. Compare coverage, field accuracy and cost per fact with the Linkup enrichment from 5c, using the 500 free trial credits.

### 4.4 Infrastructure and orchestration

- **Runtime:** Mastra server (workflows, schedules, suspend/resume, storage on Postgres). No separate queue is needed yet: schedules plus durable workflow snapshots cover it. Add a queue only if one run per project per hour stops being enough.
- **Concurrency:** Postgres advisory lock per `projectId + workflow`; run key and job key for idempotency (Linkup has no idempotency header).
- **Production:** the Mastra service on ECS next to the web app; the Postgres access decision is still open (`01` 6.2); pgvector on Aurora or RDS.
- **Observability:** Mastra traces in Postgres (redaction is decided in brick 8); run records with counts by reason id (P1).

## 5. Implementation architecture

### 5.1 The orchestrator

**Run Orchestrator (P01) is a service**, not an agent. Input: `{projectId, runType, briefVersionId, trigger}` where `runType` is `onboard | report | refresh | explore | gapfill`. It:

1. Loads the Brief snapshot and the project's budget state.
2. Builds the run plan from a fixed table (run type to workflows, in order), drops steps whose inputs already exist and are fresh (ledger and cache read before spend), and drops adapters whose terms status is not cleared (P8).
3. Quotes the plan in dollars. Over the cap: create an inbox item (`gate: quote`) and stop.
4. Takes the project lock, starts the workflows and records the run envelope (`01` 7.1).
5. Collects results as ids and counts only. Turns any `needs_confirmation` suspend into an inbox item.

It never calls a model. Sub-workflows never start other workflows; only the orchestrator does (no nesting).

### 5.2 Contracts between axes (ids only between steps)

| From to | Contract |
|---|---|
| A to B, C, D | `BriefSnapshot {briefVersionId, fields with status}` |
| B to C | `QueryPlan {adapterId, queries[], negatives[], domains[]}` |
| C, D to E | `Evidence {id, projectId, sourceId, url, fetchedAt, publishedAt?, language, kind, text, quote?, embedding}` |
| E to F | Evidence ids, themes `{themeId, evidenceIds[], label}` |
| F to G | `Insight {claim, evidenceIds[], verdict, confidence}` plus `Gap {reasonId, detail}` |
| G to K | `ReportSection {sectionId, sentences→claimIds, gaps[]}` |
| J to K | `Alert {themeId, rule, before, after, evidenceIds[]}` |
| Any to K | `InboxItem {gate, detail, resume, projectId, runId}` (P4) |

### 5.3 Diagram

```mermaid
flowchart TB
  subgraph UI["Next.js: onboarding, workspace, inbox"]
    U1["Onboarding chat"]
    U2["Report and evidence explorer"]
    U3["Inbox: approvals, quotes, alerts"]
  end
  GW["Gateway: session, projectId, rate limit"]
  SCH["Mastra schedule (refresh)"]

  subgraph ORCH["Run Orchestrator P01 (service, no model)"]
    PLAN["Plan table by run type, freshness skip, terms filter"]
    QUOTE["Quote and caps P07"]
    LOCK["Project lock + run envelope"]
  end

  subgraph WF["Workflows (single-pass, never nested)"]
    A["A Brief + Onboarding<br/>no-tool steps"]
    B["B Query plan<br/>service + cheap step"]
    C["C Listener<br/>freshness, dedup, cheap classifier"]
    D["D Competitor enrichment<br/>cheap extractor + quote check"]
    F["F Insights: segments, objections<br/>no-tool steps"]
    FX["F Explore<br/>ONLY tool-using agent, read-only, 4 steps"]
    G["G Report R01<br/>parallel sections + I18 experiments"]
    J["J Monitor<br/>theme matching, trend rules, diff"]
  end

  subgraph SVC["Services (code)"]
    E["E Ledger + Verifier + evidence-id guard"]
    R["Reasons registry P1"]
    ADP["Source adapters + manifest P8<br/>Linkup, replay, feeds, later APIs"]
    GRD["Guards: injection, PII, budget"]
  end

  DB[("Postgres + pgvector:<br/>briefs, evidence, insights, reports,<br/>theme_observations, market_events, inbox_items")]

  L["L Lead chain (experimental, blocked)"]

  U1 --> GW --> A
  U2 --> GW
  U3 --> GW
  GW --> ORCH
  SCH --> ORCH
  ORCH --> B --> C
  ORCH --> D
  ORCH --> F
  ORCH --> FX
  ORCH --> G
  ORCH --> J
  C --> ADP
  D --> ADP
  C --> E
  D --> E
  F --> E
  FX --> E
  G --> E
  J --> E
  E --> DB
  J -- "Alert" --> U3
  ORCH -- "needs_confirmation / quote" --> U3
  G --> U2
  WF -.-> GRD
  WF -.-> R
  E -.-> L
  L -. "drafts only" .-> U3
```

### 5.4 Flow of one report run

1. The founder finishes onboarding (A), and Brief v1 is saved.
2. The orchestrator gets `runType: report`: it plans B, C, D, F (segments, objections), then G; quotes; locks; starts the workflows.
3. B builds the query plan. C collects through cleared adapters, drops stale and duplicate items with reason ids, classifies, and writes evidence. D enriches up to 5 competitors in parallel with C.
4. F clusters and labels themes, generates claims, sends them through the Verifier, and saves insights and gaps.
5. G writes each section from verified claims only, runs capped gap-fill searches for named gaps, lints prose (P7), adds I18 experiments, and streams sections to the UI.
6. The schedule later fires `refresh`: C runs again, J matches new clusters to existing themes, updates `theme_observations`, applies trend rules, and raises alerts in the inbox. A founder click on an alert can start `explore` or a report update.

## 6. Revised build order (2026-11-11)

This replaces the order after brick 6 in `04` section 3. What changed:
- The dashboard (`feat/dashboard-ui`) is now the workspace.
- AI visibility tracking joins the product.
- SEO is built in-house.
- The career-ops patterns from section 2.3 are placed inside the bricks below, not run as separate work.

**Elmo is a reference, not a dependency.** [Elmo](https://github.com/elmohq/elmo) (MIT, `~/elmo`) is an open-source AI-visibility platform. We take ideas from its data model, metrics, rollups and API shape. We don't copy its code or run it as a service: Wisentry builds its own version on our stack (Mastra, Postgres, Next), with our own changes. If any snippet is ever copied, it keeps Elmo's MIT notice in the file header. The same goes for career-ops.

| Step | What | Why now | career-ops patterns inside | Exit check |
|---|---|---|---|---|
| **F0 Fix and consolidate** | Merge the stacked branches (brick 1 to 5c) into `main` through PRs in order, so the agents CI job finally runs (untested since brick 1). Commit the dashboard UI. Decide the two 5c follow-ups (they wait on the review-site answer). Add the reasons registry and the single-pass rule. | Everything since brick 1 sits on unpushed branches. Each new brick on top makes merging harder. | P1, P4 (doc), P2 and C2 (5c follow-ups) | `main` holds bricks 1 to 5c with green CI; the dashboard is committed |
| **V1 Dashboard data layer** | One server-side contract the dashboard views read, with a `sample` implementation (today's data) and a live one, picked by env. Project-to-brand mapping. No UI redesign. | Every later brick plugs into this instead of into components. | none | Every section renders through the contract on sample data; views unchanged |
| **V2 AI visibility core** (inspired by Elmo) | Brand, competitors and prompts seeded from the Brief. Scheduled runs against answer engines. A mention and sentiment judge (**research Jev first**, see below). Visibility, share of voice, sentiment and position rollups. Feeds the Mentions and Answers sections. | The dashboard is built for it, and it reuses Brief, budget and schedules | P8 (one manifest per answer engine: terms status, price, cadence), P5 (project lock), P1 | Stub-mode runs fill Mentions and Answers; one capped real run on one brand, with its cost recorded |
| **V3 Citations, opportunities, fan-out** | Cited URLs and domains with categories, citation gaps leading to opportunities, and the web queries engines ran. Feeds Sources and Searches. Citations are stored as ledger evidence (X01), so the Verifier can check opportunity claims. | Same runs as V2; this is where visibility links to our evidence system | P10 (per-domain card), P1 | Sources and Searches live; every opportunity cites stored citations |
| **7 Evidence report** | R01 report from verified insights (brick 6), shown in the dashboard. Gap-fill searches, contradiction pass, prose lint. | The core Wisentry deliverable; the insights already exist | P3, P7, P10 | Brick 7 exit check in `04` |
| **S1 SEO (in-house)** | Search performance, keywords, pages, technical and backlinks. Google Search Console and Bing Webmaster connect, plus our own technical crawl (reusing the brick 2 fetcher and SSRF guard). Cross-channel SEO vs AI-visibility view. | Built ourselves; needs real accounts for the OAuth connections | P1 | The SEO section is live for one connected site |
| **8 Guards hardened** | Real auth (D3), monthly caps, privacy and deletion, trace redaction, injection coverage test, approval inbox. | **Before any real user.** S1 OAuth tokens and V2 brand data make this urgent. | P6, P4 (code) | Brick 8 exit check in `04` |
| **Q Quality re-run** | Choose paid models, then re-run the Brief accuracy replay (brick 2), the Streaks check (brick 3), the brick 6 groundedness eval and the V2 judge eval. | Done 2026-11-16 (`04` items 120 to 125): writer Kimi K2.5, Verifier Mistral Large 3, read-through Sonnet 4.6; several bars not met and named there, human reads still open | none | Bars met or consciously reset |
| **J Monitoring and alerts** | Theme identity across runs, trend rules (distinct days, independent sources), visibility-drop and new-competitor alerts, market events, feed adapter. | Needs V2 and brick 6 data over time | P5, P9, C1 | An alert is raised from replayed data |
| **10 Experiments** | I18 | After the report | none | `04` |
| **9 Country opportunity** | I13, X03 | Blocked on the statistics terms check | none | `04` |
| **11 Lead chain** | Q01, E01 and the rest; Reverse Contact for company data first (section 4.3.1) | Blocked: fresh source, terms, privacy | C3 | `04` |
| **Z Deploy the agents backend (last)** | Run the agents server, its database and migrations on AWS (ECS Fargate, Aurora with pgvector or equivalent, the Bedrock task role from the runbook), point the web app at it, turn on live dashboard mode in production. | **Decided 2026-11-15: this is the last step, once the product features are ready.** Until then the agents server runs locally and in the eval tasks only; live dashboard mode stays dev-only (it throws in production). Needs brick 8 (real auth, caps, privacy) done first. | none | The dashboard on the public site reads live data for one real project, with the agents server deployed behind auth |

**Jev (research item, first step of V2).** Elmo judges mentions and sentiment with Jev, a model from TypeSafe (`typesafe.ai`, also on OpenRouter as `typesafe/jev-1.13`). Before choosing a judge, find out:
- what Jev is and who runs it;
- its price per answer, its terms and its data retention;
- whether it's available through OpenRouter only or directly;
- its accuracy on our answers.

Compare it with our own judge: a no-tool structured step on a paid model from another family, the same pattern as the brick 4 Verifier judge. Score both on a small labelled set of AI answers (mentions, sentiment, quoted passage). Pick on accuracy, then cost. Never depend on a judge we can't replace.

**Parallel work:** V1 can start while F0's PRs are in review, because it touches only new files on `feat/dashboard-ui`. S1's crawl part can run alongside V3. Everything else stays in order.
