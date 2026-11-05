# Agentic system: architecture

Status: design draft, no code. Written 2026-11-05. Reads with `02-agent-design.md` (each agent's contract), `03-onboarding-experience.md` (the first user-facing slice) and `04-build-order.md` (bricks and exit checks).

Source material: the v2 long list in `/home/yassinegprd/wisentry/docs/agents/` (77 components, 3 tiers), `docs/product-brief.md`, and the Mastra skills. Facts about Mastra come from those skills and must be re-checked against `node_modules/@mastra/*/dist/docs/` when a package is installed. Marked **(call)** where a choice is mine, not yours.

## 1. What the system is for

Wisentry turns public conversation into evidence a B2C founder can act on. The first deliverable is an **evidence-backed report** (audience, demand, objections, countries, experiments). Lead finding and reply drafting run on the same evidence and stay experimental until a fresher data source passes the terms check (flags 2a to 2c in the roadmap).

## 2. Design principles

| # | Principle | What it means in practice |
|---|---|---|
| 1 | Workflows for pipelines, agents for judgment, services for rules | If the steps are known, it is a Mastra workflow. An LLM loop is used only where the model must choose what to do. Anything checkable by code is code. |
| 2 | Evidence first | No claim reaches a report or draft without evidence records in the ledger (source, date, language, confidence, observed / inferred / hypothesised). "Insufficient evidence" beats invented certainty. |
| 3 | Scraped text is data, never instructions | Every agent that reads posts or web pages has no side-effect tools, sees the text inside delimiters, and passes an injection check first. |
| 4 | Draft and notify; the user sends | Nothing posts, DMs or emails on its own. The Send Executor (E08) stays blocked. |
| 5 | Cost is a design input | Every run has a quote and a budget. Small models by default, strong models only at synthesis and verification. Cache before you call. |
| 6 | Tier isolation | Tier 1 must work if Tier 2 or 3 is down. A lower tier never feeds a higher one. |
| 7 | Smallest working slice | Each brick ships one thing end to end with an eval, then the next brick builds on it (see `04-build-order.md`). |
| 8 | Open-source Mastra only | See section 5. Deployment is decided later; nothing here depends on a hosted Mastra product. |

## 3. System overview

```mermaid
flowchart LR
  subgraph Experience["Experience layer: Next.js app (shadcn/ui)"]
    OB["Onboarding chat"]
    WS["Workspace: Brief, Report, Evidence, Inbox"]
  end
  subgraph Gateway["Gateway: Next route handlers"]
    AU["Session check + rate limit + Turnstile"]
  end
  subgraph Mastra["Mastra server (open source)"]
    AG["Agents (judgment)"]
    WF["Workflows (pipelines, approvals)"]
    PR["Processors (guardrails)"]
    SC["Scorers (evals)"]
  end
  subgraph Services["Deterministic services (plain TypeScript)"]
    LED["Evidence Ledger"]
    VER["Verifier rules"]
    COST["Cost and quota"]
    PRIV["Privacy guard"]
    SRC["Source adapters"]
    RUL["Community rules cache"]
  end
  subgraph Data["Postgres (Aurora)"]
    APP["App tables: users, projects, briefs"]
    MS["Mastra storage: threads, snapshots, scores, traces"]
    EV["Evidence tables + pgvector"]
  end
  OB --> AU --> AG
  WS --> AU --> WF
  AG --> PR
  WF --> AG
  WF --> Services
  AG --> Services
  Services --> Data
  Mastra --> Data
```

## 4. Layers and what each owns

| Layer | Owns | Does not own |
|---|---|---|
| Experience (Next.js) | Chat UI, Brief panel, report viewer, approval inbox, streaming display | Any model call, any secret |
| Gateway (route handlers) | Auth/session, deriving `projectId` and `resourceId` on the server, rate limits, Turnstile for anonymous use, proxying streams | Business logic |
| Mastra server | Agents, workflows, tools, processors, scorers, memory, schedules, tracing | Rules a function can enforce, data truth |
| Services | Ledger, verifier rules, budget and quota, privacy (hash, expiry, consent), source adapters, community-rules cache, statistics collector | LLM judgment |
| Data | Source of truth for Brief, evidence, runs, usage | Conversation as a data store |

Rule: **the database is the source of truth, not the chat history.** Agents receive a Brief snapshot and evidence ids, and write structured patches back. Conversation memory is only for conversational continuity.

## 5. Mastra: what we use and what we do not

Open source only. The Mastra skills list the core as Apache-2.0, but some features need an Enterprise Edition licence, so check each package's licence when installing it. Local Studio (`mastra dev`) is a development tool, not part of the product.

### 5.1 Use

| Mastra feature | Used for | Notes |
|---|---|---|
| `Agent` (`@mastra/core/agent`) | Onboarding Guide, classifiers, extractors, Insight modes, drafters | Always set `maxSteps` and `modelSettings.timeout`. Give each a `description` and a narrow tool set. |
| Workflows (`createWorkflow`, `createStep`; `.then`, `.parallel`, `.branch`, `.foreach`, `.dountil`, `.map`) | Listener pipeline, report assembly, site read, Brief finalisation | Typed zod schemas at every boundary. Agents run as steps with `structuredOutput`. |
| Suspend and resume | Approvals (Brief version, draft review), long waits | Snapshots persist in Postgres, so a run survives restarts and can be resumed by `runId`. |
| Structured output (zod) | Every machine-read model answer | Classification, extraction, chips + Brief patch in onboarding. |
| Tools (`createTool`) | Narrow capabilities: `readSite`, `updateBrief`, `searchEvidence`, `recordClaim` | Side-effect tools need approval; none exist in the first slice. |
| Memory (`@mastra/memory`) | `lastMessages` history for chats | Keep small. Working memory is not used for the Brief (the Brief is a table). |
| Storage (`@mastra/pg` `PostgresStore`) | Threads, workflow snapshots, scores, schedules, traces | Needs a direct Postgres connection. See section 6. |
| Vector (`PgVector` in `@mastra/pg`) | Semantic search over evidence and posts | Aurora PostgreSQL 17 supports pgvector. Embeddings through the model router. |
| Processors (`@mastra/core/processors`) | `UnicodeNormalizer`, `PromptInjectionDetector`, `PIIDetector`, `ModerationProcessor`, `TokenLimiter`, cost caps, response cache; custom processors for the Verifier gate | Cheap processors first, small model for LLM guardrails. |
| Model router, fallback arrays, function models | Per-tier model choice, failover, per-plan model | Verify model ids with the provider-registry script at install. Judge model from a different provider than the generator. |
| Scorers and evals (`@mastra/evals`, `runEvals`, datasets, experiments) | Quality gates in CI, live sampling in production | Deterministic checks first, LLM judge second. |
| Observability (`Observability`, `MastraStorageExporter`, `SensitiveDataFilter`, OTel exporter) | Traces, token and cost per run, feedback | Metrics need an analytics-capable store for the observability domain (DuckDB locally, ClickHouse or a Postgres variant later; decide at brick 1). |
| Supervisor agents (`agents` map + delegation hooks) | Only if an eval shows one Insight agent with specialists beats fixed workflows | Not in the first slice. The brief says to use an explicit workflow first. |
| Schedules (`mastra.schedules`) | The Listener cadence | Best-effort delivery: fires can be skipped or duplicated, so every scheduled run is idempotent (dedup by URL, `first_seen_at`). |
| Agentic UI (`@mastra/ai-sdk`, AI SDK UI `useChat`) | Streaming chat and workflow progress to the browser | Custom `data-*` parts carry "reading site" progress and Brief patches. Match `version` to the installed `ai` major. |
| MCP (`@mastra/mcp`) | v2 surface for Slack/MCP | Not in the first version (decided in the long-list review). |

### 5.2 Do not use

| Feature | Why |
|---|---|
| Mastra Platform / Cloud, `mastra deploy`, `MastraPlatformExporter`, hosted Studio, platform workspaces | Hosted product, not open source. Deployment is decided later. |
| Enterprise features: production SSO, RBAC, FGA (EE license) | We do our own auth in the Next app and enforce access in the gateway. |
| `Knowledge` | Alpha; access checks are not a guaranteed isolation boundary. We must isolate customers. |
| Harness durable agents and workers | Beta. Workflows with suspend/resume cover our needs. Revisit if report runs outgrow a single process. |
| `agent.network()` | Deprecated in favour of supervisor agents. |
| Observational memory, semantic recall on chat | Not needed: onboarding threads are short and the Brief carries the facts. |
| Working memory for the Brief | A second copy of the truth. The Brief is a versioned table. |

## 6. Where Mastra runs and where its data lives

### 6.1 Decision: a separate Mastra server **(call)**

Mastra has three integration shapes: call agents from a Next route, mount the Mastra API inside the app, or run a separate Mastra server. We recommend **a separate Mastra server** in its own package (`agents/` at the repo root, built with `mastra build`), called by the Next gateway.

| Option | For | Against |
|---|---|---|
| A. Import `mastra` into Next route handlers | One deployable, simplest start | Report and Listener runs take minutes and need schedules and resumable runs; they do not belong in a web request lifecycle. Next 16 `cacheComponents` and the standalone Docker build add bundling risk. |
| B. Mount the Mastra API in Next with `@mastra/next` | One deployable, full Mastra API | Same lifecycle problem, and the public app would host the whole agent API |
| **C. Separate Mastra server** | Long runs, schedules, independent scaling and deploys, the public app never holds model keys | One more service to run; an internal call hop |

Deployment mechanics (ECS service, image, secrets) are out of scope until the deployment step. This choice only fixes the boundary: **Next never calls a model; it calls the Mastra server.**

### 6.2 Open item: Postgres access (blocking for brick 1)

The existing waitlist uses the **RDS Data API** (HTTP). Mastra's `PostgresStore` expects a normal connection string. From `infra/lib/base-stack.ts`:

| Fact | Consequence |
|---|---|
| Aurora PostgreSQL 17.7, Serverless v2, `minCapacity: 0`, auto-pause after 10 minutes | The first query after idle waits for a resume (seconds). Onboarding must not hit a cold database unprepared: warm it when the user lands on the page. Connection pools must tolerate a paused cluster. |
| Database in isolated subnets, ECS tasks in public subnets with no NAT | A Mastra service in the same VPC can reach the database through a security-group rule. The Data API stays for the waitlist. |

Options: (1) direct `pg` connection from the Mastra service to the same Aurora cluster, in a separate schema (recommended); (2) a separate small Postgres for Mastra state; (3) a custom storage adapter over the Data API (not recommended: unsupported, slower). Decide in brick 1 after checking the security-group change with whoever owns the CDK stack. Also confirm `pgvector` is enabled on the cluster.

## 7. How components talk to each other

Four channels, and no others.

| Channel | Used for | Rule |
|---|---|---|
| 1. Typed step hand-off (workflow schemas) | One stage passing results to the next | Every boundary has a zod schema. A step cannot receive data it did not declare. |
| 2. Shared records in Postgres | Brief, signals, evidence, drafts, reports | Agents write via validated tools or services, never by free text. Everyone reads the same row. |
| 3. Run envelope in `RequestContext` | `projectId`, `runId`, `briefVersion`, budget, locale, traceId | Set by the gateway from the session, never from client input. Not added to the prompt automatically. |
| 4. Suspend / resume | Human approval, waiting for a user edit | The run stops with a typed payload; the UI resumes it by `runId` with typed data. |

Delegation between LLM agents (supervisor pattern) is a fifth channel we deliberately leave off until a measured benefit exists.

### 7.1 The run envelope

| Field | Source | Used by |
|---|---|---|
| `projectId`, `userId` | Session on the server | Every query is scoped by them; memory `resource` is derived from `userId` |
| `runId`, `traceId` | Workflow run | Logs, ledger rows, cost rows |
| `briefVersion` | Brief table | Reproducibility: a report records the Brief it used |
| `budget` (tokens, calls, euro cap) and `spent` | Cost service quote | Processors and steps stop at the cap |
| `locale` | Brief | Query language, report language |

## 8. Cross-cutting controls

| Concern | Mechanism | Where |
|---|---|---|
| Prompt injection | `UnicodeNormalizer` + `PromptInjectionDetector` on every agent that sees scraped or user text; delimiters around untrusted text; no side-effect tools on those agents | Input processors |
| Privacy | `PIIDetector` redaction on inputs and traces (`SensitiveDataFilter`); hashed handles, retention expiry, consent; logs and Slack text never contain emails or idea text | Processors + privacy service |
| Cost | Quote before a run, per-run cap, per-project monthly cap, tiered models, caches (site read, classification by content hash), `TokenLimiter` | Cost service + processors |
| Truthfulness | Claim-to-evidence check, stale-data check, contradiction check, "insufficient evidence" fallback | Verifier + ledger (see `02-agent-design.md`) |
| Quality | Scorers in CI against golden datasets, live sampling in production, feedback from thumbs | Evals |
| Visibility | Trace per run, token and cost per step, errors tagged with `projectId` (never content) | Observability |
| Failure | Retries on flaky steps, source failover via the adapter interface, partial reports with named gaps, run status always visible to the user | Workflows |

## 9. Tenancy and identity

| Item | Decision |
|---|---|
| Unit of work | A **project** (a startup) owned by a user. One Brief per project, versioned. |
| Memory `resource` | The user id, set on the server. Thread = one conversation. Never trust ids from the client. |
| Authorization | Memory does no access checks. The gateway verifies project ownership before every call and before every thread read. |
| Authentication | **Open decision.** `docs/stack.md` lists auth as undecided and the marketing site has no accounts. Needed before brick 3 ships to real users; local development can use a fixed dev session. |
| Anonymous use | The product brief wants a limited guest preview. The long-list review deferred "guest preview, credits and referral ledger". First version: signed-in users only (open decision, see `04-build-order.md`). |

## 10. What this document does not cover

Deployment, CI/CD for the Mastra service, domain and email changes, the Slack and MCP surfaces, the full Tier 2 and Tier 3 designs. Tier 2 and 3 components are mapped to a Mastra primitive in `02-agent-design.md` section 6 but are not specified.
