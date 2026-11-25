# Agentic system: architecture

Status: design draft, no code. Written 2026-11-05. Reads with `02-agent-design.md` (each agent's contract), `03-onboarding-experience.md` (the first user-facing slice) and `04-build-order.md` (bricks and exit checks).

Source material: the v2 long list in `/home/yassinegprd/wisentry/docs/agents/` (77 components, 3 tiers), `docs/product-brief.md`, and the Mastra skills. Facts about Mastra come from those skills and must be re-checked against `node_modules/@mastra/*/dist/docs/` when a package is installed. Marked **(call)** where a choice is mine, not yours.

## 1. What the system is for

Wisentry turns public conversation into evidence a founder can act on, for three business classes (B2C first, then B2B and B2B2C; section 1.1). The first deliverable is an **evidence-backed report** (audience, demand, objections, countries, experiments). Lead finding and reply drafting run on the same evidence and stay experimental until a fresher data source passes the terms check (flags 2a to 2c in the roadmap).

### 1.1 Business classes (founder-approved 2026-11-19, #182 section 6, Q24)

Where older text in these docs says B2C, read B2C as the first class Wisentry serves, not the only one. `docs/product-brief.md` and `docs/design-brief.md` are not edited here.

* Classes: three policy packs (b2c, b2b, b2b2c) plus traits (consumer app, e-commerce, local, SaaS, services/agency, marketplace). Traits change labels and chips only. Packs decide which sources, widgets and actions are allowed, and can only narrow the one registry. Design: ADR #179. Code: `agents/src/registry/classes/` (C1).
* Class order (Q3): B2C consumer app, B2B SaaS, B2B2C; then e-commerce, marketplace, agencies and local.
* B2B v1 is company level only. No people data, contact finder, email verify or buying committee until brick 11 is unblocked, the #172 checklist is done and an advisor has reviewed it.
* Every class gets drafts only. Wisentry never sends, posts or publishes for the user (principle 4).
* Validation: the pilot adds [PLACEHOLDER: number of B2B founders] B2B founders next to the B2C sample, and a B2B eval set is built from [PLACEHOLDER: B2B eval site list, drafted by growth (Q28)].
* Access and business model are unchanged: free, with credits and referrals. A class is not a paid tier.

## 2. Design principles

| # | Principle | What it means in practice |
|---|---|---|
| 1 | Workflows for pipelines, agents for judgment, services for rules | If the steps are known, it is a Mastra workflow. An LLM loop is used only where the model must choose what to do. Anything checkable by code is code. |
| 2 | Evidence first | No claim reaches a report or draft without evidence records in the ledger (source, date, language, confidence, observed / inferred / hypothesised). "Insufficient evidence" beats invented certainty. |
| 3 | Scraped text is data, never instructions | Every agent that reads posts or web pages has no side-effect tools, sees the text inside delimiters, and passes an injection check first. |
| 4 | Draft and notify; the user sends | Nothing posts, DMs or emails on its own. The Send Executor (E08) stays blocked. Notify includes email to the account owner only (the digest): it goes to Mailpit, and SES stays off until step Z. |
| 5 | Cost is a design input | Every run has a quote and a budget. Small models by default, strong models only at synthesis and verification. Cache before you call. |
| 6 | Tier isolation | Tier 1 must work if Tier 2 or 3 is down. A lower tier never feeds a higher one. |
| 7 | Smallest working slice | Each brick ships one thing end to end with an eval, then the next brick builds on it (see `04-build-order.md`). |
| 8 | Open source first, AWS later | Mastra open source only (section 5). Before production, everything runs from open-source Docker images (section 6.3). Which AWS services replace them is decided afterwards; nothing here depends on one. |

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
  subgraph Data["Postgres (container now, AWS later)"]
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

### 3.1 Diagrams

Three diagrams, drawn with [stack-diagram](https://github.com/caru-ini/stack-diagram) (MIT). Each HTML file is self-contained and is the source; the PNGs are rendered from it in light and dark. They live in `diagrams/`.

| Diagram | Shows | Files |
|---|---|---|
| Pre-production stack | What runs in Docker (open-source images and our two builds) and which hosted APIs stay outside (section 6.3, 6.4) | `docker-stack.html`, `docker-stack.png`, `docker-stack-dark.png` |
| From chat to evidence report | The Tier 1 report chain and the records each stage reads and writes (`02-agent-design.md` section 7) | `report-chain.html`, `report-chain.png`, `report-chain-dark.png` |
| One onboarding turn | Per-message flow of the Onboarding Guide (`03-onboarding-experience.md` section 4) | `onboarding-turn.html`, `onboarding-turn.png`, `onboarding-turn-dark.png` |

![Pre-production stack](diagrams/docker-stack.png)

![From chat to evidence report](diagrams/report-chain.png)

![One onboarding turn](diagrams/onboarding-turn.png)

If a design change touches these, edit the HTML and re-render; do not redraw by hand.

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
| Observability (`Observability`, `MastraStorageExporter`, `SensitiveDataFilter`, OTel exporter) | Traces, token and cost per run, feedback | Decided (D6): `PostgresStoreVNext` from `@mastra/pg` stores traces and metrics in the same Postgres (day-partitioned tables; checked against the `@mastra/pg` 1.35.0 docs). No DuckDB. Never add `MastraPlatformExporter`. |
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

### 6.2 Open item: Postgres access (production only)

Before production this item does not block anything: the pre-production stack uses a plain Postgres container (section 6.3). It matters when we choose the AWS database. The existing waitlist uses the **RDS Data API** (HTTP). Mastra's `PostgresStore` expects a normal connection string. From `infra/lib/base-stack.ts`:

| Fact | Consequence |
|---|---|
| Aurora PostgreSQL 17.7, Serverless v2, `minCapacity: 0`, auto-pause after 10 minutes | The first query after idle waits for a resume (seconds). Onboarding must not hit a cold database unprepared: warm it when the user lands on the page. Connection pools must tolerate a paused cluster. |
| Database in isolated subnets, ECS tasks in public subnets with no NAT | A Mastra service in the same VPC can reach the database through a security-group rule. The Data API stays for the waitlist. |

Options: (1) direct `pg` connection from the Mastra service to the same Aurora cluster, in a separate schema (recommended); (2) a separate small Postgres for Mastra state; (3) a custom storage adapter over the Data API (not recommended: unsupported, slower). Decide at the AWS step after checking the security-group change with whoever owns the CDK stack. Also confirm `pgvector` is enabled on the cluster.

### 6.3 Pre-production environment: open-source Docker images only

Decided by the founder: develop and test on open-source containers first, then choose AWS services for production.

| Need | Image (open source) | Replaces on AWS later | Notes |
|---|---|---|---|
| Database + vectors | `pgvector/pgvector` tag `pg17` | Aurora PostgreSQL 17 or RDS | Same major version as the current Aurora cluster (17.x) so SQL and `pgvector` behave alike |
| Mastra server | Our own image on the official `node` image (Node 22, as in CI) | ECS task or other | Built from `agents/`; its only config is `DATABASE_URL`, model keys and the run envelope settings |
| Web app | Our own image (the existing `Dockerfile`) | ECS behind CloudFront | Already standard Next output |
| Outgoing email (welcome mail, alerts) | `axllent/mailpit` | SES | Catches mail locally; nothing leaves the machine |
| Traces and cost metrics | Same Postgres container, via `PostgresStoreVNext` (decision D6) | Chosen later | No extra container. ClickHouse or self-hosted Langfuse stay options if trace volume outgrows Postgres |
| Object storage (only when a feature needs files) | `minio/minio` | S3 | Not needed for the first release |

Rules that keep the later AWS move small:

1. **Everything is configuration.** Each service is reached through one environment variable (a connection string or URL). No code names an AWS service. Swapping Postgres, mail or storage is a config change plus infrastructure work.
2. **Same shape as production.** Same Postgres major version, same extensions, schema created by migrations (never by hand), Node 22 images.
3. **One command to run it all**, with a Compose file and an `.env.example` listing every variable (no values). Compose files are written in brick 1, not in this document.
4. **Be explicit about what stays external.** No models run locally (the founder's PC cannot host them). Language models, embeddings, Linkup and other data sources, and Cloudflare Turnstile are hosted services, not containers (section 6.4). Turnstile has published test keys for development. Calls cost money or use free-tier quota even in Docker, so the budgets in `04-build-order.md` apply to pre-production too.
5. **The Aurora cold-start behaviour is not reproduced locally.** Keep a test that simulates a slow first database call, so the onboarding fix is not forgotten when the AWS database arrives.

### 6.4 Models and embeddings before production (hosted APIs, by choice)

Decided by the founder: no local models. Test with hosted open-source and low-cost models, and use AWS for embeddings.

| Job | Source | Mastra route | Notes |
|---|---|---|---|
| Generator models while building and testing | Ollama Cloud, OpenRouter, Google Gemini | Router strings `ollama-cloud/<model>` (`OLLAMA_API_KEY`), `openrouter/<provider>/<model>` (`OPENROUTER_API_KEY`), `google/<model>` (`GOOGLE_API_KEY`) | All three are in the model router. Verify model ids with the provider-registry script at install |
| Judge models | A different **model family** from the generator (changed 2026-11-05: Gemini's free tier allows about 20 requests a day per model, too little for evals) | Same router | All on Ollama Cloud, one family per role: gpt-oss extracts, Gemma detects injection, Nemotron judges |
| Embeddings | AWS (Amazon Bedrock embedding models) | The `embedder` option accepts an AI SDK embedding model, so the AWS side would be the AI SDK Bedrock provider (`@ai-sdk/amazon-bedrock`). The router's own embedding list has OpenAI and Google only, and VoyageAI separately | **Verify at install:** the Bedrock embedding model is available in our region and enabled for the account, and plugs into `Memory`/`PgVector`/`embedMany` |
| Bedrock chat models (optional, also for production later) | Amazon Bedrock | Mastra's docs say Bedrock is available through the AI SDK: install `@ai-sdk/amazon-bedrock` and pass the model object as the agent's `model`. It has no router string like `anthropic/...` | Checked against mastra.ai/models/providers/amazon-bedrock on 2026-11-05 |
| Token counting for `TokenLimiter` and caps | In-process estimate | Mastra `TokenLimiterProcessor` | Mastra's reference says counts are estimated with `tokenx`, so no tokenizer model is needed (checked 2026-11-05). Claude has no downloadable tokenizer anyway. Estimates are approximate and differ per model, so leave a safety margin. Exact numbers come from the usage the provider reports after each call (see rule 8). Do not add an AWS call for tokenizing |

**D12 decided 2026-11-07:** `cohere.embed-v4:0` through `@ai-sdk/amazon-bedrock` in `us-east-1`, 1024 dimensions (`vector(1024)`); model id in `EMBED_MODEL`. Tested on 12 near-miss themes in EN/FR/DE/ES (synthetic sentences, 48 texts): cross-language nearest match 36/36, same meaning ranked above the opposite meaning in 142/144 pairs, 96 texts per call, about 1 s for 48 texts. Titan Text V2 scored 139/144 (one text per call, 10 to 50 s, throttled), Cohere Multilingual v3 142/144, Nova 2 Multimodal 144/144 with the smallest gap and 86 s. Small synthetic set: re-run before production. Store documents as `search_document`, queries as `search_query`.

Embedding choices that were open before brick 4 (the ledger needs a vector column of a fixed size):

| Question | Guidance |
|---|---|
| Which embedding model | Claude models are not an option: as far as I know Anthropic offers no embedding model and points to Voyage AI instead (verify). Posts are multilingual and Country Opportunity depends on it, so test candidates on French, German and Spanish fixtures first. Titan Text Embeddings V2 and Cohere Embed Multilingual are the Bedrock candidates to try (names from my knowledge, verify availability) |
| Dimension | Fixed by the model (and sometimes selectable); the pgvector column and index use exactly that size. Changing the model means re-embedding everything |
| Cost | Embed each post once, key by content hash, never re-embed on a retry |
| Credentials in Docker | A least-privilege IAM identity allowed to invoke only the chosen embedding models, via a short-lived profile or SSO. Never commit keys; Compose reads them from the environment |

Rules for working with these hosted test models:

1. **Tier function per environment.** One function maps cheap, mid and strong to a model for dev and, later, for production. Swapping a model is a one-line configuration change.
2. **Record the model.** Every eval run and trace stores the model id. Baselines are per model; switching models re-baselines.
3. **Expect weaker structured output.** Open models may fail JSON schemas. Use `structuredOutput` with `jsonPromptInjection: 'auto'` and `errorStrategy: 'fallback'`, and branch on `usedFallbackValue`. Count schema failures as an eval metric.
4. **Gateways are less complete.** OpenRouter speaks the OpenAI-compatible chat API, so some provider options (for example Anthropic caching) may be missing. Gemini can reject function calling together with a JSON response type. Our agent steps that read scraped text have no tools, and the Onboarding Guide has none, so this mostly does not bite; test any tool-using agent on the actual model.
5. **Data terms.** Free tiers and some gateways may log or train on prompts. Read each provider's terms before sending real founder data; until then use synthetic and our own test data.
6. **Quota-aware evals.** Eval runs set a concurrency cap and retry on rate limits, so a free tier does not turn a CI run into a flake.
7. **Quality bars are provisional.** Bars in `02-agent-design.md` section 9 are re-measured when the production models are chosen.
8. **Our cost service is the authority on spend.** Mastra's `TokenCostControl` is only a secondary guard: its reference says cost is approximate (metrics are written asynchronously, so fast agents can overshoot), it reads cost from the observability metrics store (so it needs an analytics-capable store, decision D6), and it counts only model calls made inside agent runs, not direct model calls in workflow steps. So P07 records the provider-reported token usage of every model call in our own table, multiplies by a price table we maintain (hosted open models and gateways may not report a price), and enforces the run and monthly caps from that table. `TokenCostControl` and `TokenLimiterProcessor` stay on agents as extra brakes.

### 6.5 Fetch layer: Scrapling decision (studied 2026-11-05)

[Scrapling](https://github.com/D4Vinci/Scrapling) (BSD-3, Python 3.10+, v0.5.1, one main maintainer) is a possible **page-fetch layer**, not a source of leads. It is not needed to start: plain HTTP plus an HTML-to-text step covers most marketing sites, so add it only when the brick 2 eval shows JavaScript-heavy sites failing.

| Use | Decision |
|---|---|
| Founder's own site in `briefFromSite` | Allowed. Plain HTTP first; browser mode only if needed |
| Competitor pages (D06), RSS and sitemaps, public statistics pages | Allowed after a per-site terms check, on an allow-list of domains |
| Reddit, X and any platform whose terms restrict scraping | **Not allowed**, with or without Scrapling. This is rule R5 (official APIs or licensed providers only) |
| Its Cloudflare and anti-bot bypass, proxy rotation, residential proxies | Not used |
| Its MCP server, given to any agent | Not used. It is built to solve CAPTCHAs, and agents that read scraped text have no tools |

If adopted: a small internal Python container behind one endpoint (`fetch(url, mode)` returning Markdown, status, fetch time and robots result), called by the source adapter (P13) so Next and Mastra stay TypeScript. `robots_txt_obey` on, AutoThrottle on, version pinned, browser mode only on request (the official image bundles browsers and is large). Pages are stored as spans and hashes where possible; check each site's terms and copyright before keeping full text.

#### 6.5.1 Update: Crawlee is the render fetcher (decided 2026-11-05)

The brick 2 snapshot run showed 2 of 17 fetched homepages (Duolingo, Habitica) are JavaScript shells, so the optional render layer is now wanted. The choice is [Crawlee](https://github.com/apify/crawlee) (Apache-2.0, TypeScript on Node, `PlaywrightCrawler`) instead of Scrapling (Python): same language as the rest of the stack, one fewer runtime.

| Decision | Detail |
|---|---|
| Shape | A separate `fetcher/` service (`POST /render` behind a bearer token). Chromium never goes into the Mastra image, and hostile page scripts run in a box of their own. Next never calls it; only the Mastra server does |
| When it is used | **Only as a fallback when plain HTTP returns a JS shell.** Never around a failed fetch: a 403, 429, robots.txt refusal or blocked address stays a failure |
| What is off | Crawlee's anti-blocking kit: fingerprint spoofing, proxy rotation, session rotation, retry-on-blocked. Honest `WisentryBot` User-Agent |
| robots.txt | Checked by our own code through the same URL guard, not by Crawlee's `respectRobotsTxtFile` (that fetch runs in the Node process and would bypass the guard) |
| SSRF in a browser | Every request goes through a context-level route that applies the same rules as the plain fetcher (http/https, ports 80/443, public addresses only). Chromium follows HTTP redirects on navigations without asking Playwright, so navigations are fetched with redirects off, the `Location` is checked, and the redirect is replayed as a guarded client-side navigation. Images, media, fonts, sockets, popups, downloads and non-GET requests are blocked |
| Real network guard (required before production) | App-level checks cannot stop DNS rebinding (the guard resolves a name, Chromium resolves it again). **Do not deploy the fetcher without a network-level guard**: egress rules denying RFC1918 and `169.254.169.254`, ideally an IP-pinning egress proxy for all browser traffic. Locally it has its own Docker network, which is enough only for development |
| Browser hardening | Each page has its own context (no shared cookies or storage), service workers blocked, `SharedWorker` removed (Playwright cannot route it), WebRTC non-proxied UDP disabled, Crawlee logging off (it prints URLs). `--no-sandbox` is used because Chromium's sandbox needs a custom seccomp profile; the compose service compensates with no capabilities, a read-only filesystem, memory/CPU/process limits and its own network, and a production setup should enable the sandbox with a proper seccomp profile |
| Better text | The rendered page's `innerText` is the text a visitor sees, so text hidden by a stylesheet class (invisible to the plain HTML cleaner) is dropped for rendered pages |
| Hosting | A 1.5 GB image with a browser. Where and how it runs on AWS is part of D11 |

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
| `budget` (tokens, calls, dollar cap) and `spent` | Cost service quote | Processors and steps stop at the cap |
| `locale` | Brief | Query language, report language |

## 8. Cross-cutting controls

| Concern | Mechanism | Where |
|---|---|---|
| Prompt injection | `UnicodeNormalizer` + `PromptInjectionDetector` on every agent that sees scraped or user text; delimiters around untrusted text; no side-effect tools on those agents | Input processors |
| Privacy | `PIIDetector` redaction on inputs and traces (`SensitiveDataFilter`); hashed handles, retention expiry, consent; logs and Slack text never contain emails or idea text | Processors + privacy service |
| Cost | Quote before a run, per-run cap, per-project monthly cap, tiered models, caches (site read, classification by content hash); our usage table is authoritative, `TokenLimiter` and `TokenCostControl` are extra brakes (6.4 rule 8) | Cost service + processors |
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

## 10. Design aids

Two skill sets guide design and build work: the Mastra skills (how to use each Mastra primitive) and the context-engineering skills (what context to give each model and how to evaluate it). The second set is mapped to our components in `02-agent-design.md` section 11. Neither is a runtime dependency.

## 11. What this document does not cover

The choice of AWS services for production and the deployment pipeline (decided after the Docker-only phase), domain and email changes, the Slack and MCP surfaces, the full Tier 2 and Tier 3 designs. Tier 2 and 3 components are mapped to a Mastra primitive in `02-agent-design.md` section 6 but are not specified.

### 6.4.1 Model assignment on Ollama Cloud (decided 2026-11-05, from one probe of each free model)

> Superseded 2026-11-11: the defaults in `src/models.ts` are now Amazon Bedrock models (`bedrock/<id>`, one family per role), because Ollama Cloud has no credit. Only the visibility judge has been measured there (04-build-order.md item 86); the table below is the Ollama Cloud assignment, still selectable with `MODEL_<TIER>`.

| Model | Seen in the probe | Role |
|---|---|---|
| `gpt-oss:120b` | 0.6 s, clean JSON | Extractor (`mid` tier) |
| `gpt-oss:20b` | 1-4 s, heavy hidden reasoning; hit a 1,500-token output cap on 6 of 14 pages | Suggester and other short tasks (`cheap` tier); not for extraction |
| `gemma4:31b` | 0.6-0.9 s, almost no reasoning tokens, JSON wrapped in a code fence | Injection detector (`judge` tier in `models.ts`) |
| `nemotron-3-ultra` | clean JSON, one call took 8.6 s | Eval judge, later the Verifier's support judge (`strong` tier) |
| `nemotron-3-super` | 1.2-1.6 s, clean JSON | Backup judge |
| `nemotron-3-nano:30b` | reasoning used the whole token budget in JSON mode | Avoid for structured output |
| `beam` | 0.8 s, clean JSON, family unknown | Spare; not for the detector or judge until its family is known |

Independence is checked in code by model family (`familyOf` in `agents/src/models.ts`): the detector must differ from every generator, and the eval judge must differ from the extractor, suggester and detector. The cost of one platform: an outage, quota or logging policy hits all three roles together.

