# Wisentry 9-agent team on Telegram: research and design

> **Superseded 2026-11-17.** The founder chose another setup. The team runs as Claude Code subagents in one long-running session on the PC, prompted from Telegram through the official Claude Code channel plugin, with no Bedrock and no new server. The current prompt is `docs/prompts/agent-team-handoff-prompt.md`. The Mastra `team/` design below is kept for reference only. Its Telegram facts, model prices and skill mapping still hold.

Research only, 2026-11-16. Nothing has been built.

Labels used below: **[V]** checked today in the repo, the installed Mastra docs or an official page.
**[R]** a recommendation. **[A]** an assumption that still has to be checked.

---

## 0. What is already in place (checked in the repo) and what blocks the work

- [V] `agents/` is a Mastra server (`@mastra/core` 1.82.0, `@mastra/memory` 1.41.0, `@mastra/pg` 1.35.0, Node 22) with Postgres + pgvector (`PostgresStoreVNext`, schemas `mastra` and `mastra_obs`). It is the **product** backend (Brief, Guide, Listener, insights, reports, monitor). Its parts can be reused:
  - `agents/src/bedrock-model.ts` (`bedrock/<id>` resolver, credential chain, no keys)
  - `agents/src/lease.ts` (one holder per job, renewable lease row)
  - `agents/src/inbox/*` (approval inbox, resume survives a restart)
  - `agents/src/spend/*` (monthly caps, prices)
  - `agents/src/guards/registry.ts` (every agent declares what it reads and what shields it; a test enforces this)
  - `agents/src/mastra/schedules.ts` (idempotent schedules)
  - `agents/src/mastra/redact-spans.ts` (no message text in traces), `scripts/migrate.ts`
- [V] Standing rules (`docs/agents-system/session-rules.md`, memory):
  - open-source Mastra only, with no Platform/Cloud/Connect and no alpha or beta features
  - **full AWS**: every model call goes through Bedrock (`assertBedrockOnly`)
  - work only in the fork `YGhorbel/wisentry-app`
  - ask before any AWS call, spend, push or PR
  - never read `.env`
  - deploying the agents is the **last** step
  - the team now owns the UI (founder order 2026-11-18); eng builds it from approved proposals
  - no Reddit/X scraping (R5)
- [V] **Blocker:** since 2026-11-16 every Bedrock model call on the account fails (`Error 002`, AWS case 179484095200959). Nothing that calls a model can be tested live until AWS lifts it.
- [V] Before the block, the account could call Claude Sonnet 4.6, Haiku 4.5, Opus 4.5 and Opus 4.6. Every Claude 5.x model was **refused**.
- [V] Anthropic's retirement dates ("not sooner than"): Haiku 4.5 on Oct 15 2026 (already past), Opus 4.5 on Nov 24 2026, Opus 4.6 on Feb 5 2027, Sonnet 4.6 on Feb 17 2027. The Claude models the account can call today are all close to retirement. **Ask AWS for Claude 5.5 access on Bedrock** in the same support thread.

## 1. Recommended architecture (summary)

[R] Add a new package, `team/`. It is a separate Mastra server, a sibling of `agents/`, and it holds the 9 agents.

- **Why separate:** the product server has customer-data guards, consent, privacy sweeps and spend caps per customer project. The team needs other powers (GitHub write, repo checkout, Claude Code) and must never see customer data. Keeping them apart keeps each set of permissions small. CI already installs each package on its own, so `team/` copies the small helpers it needs and never imports from `agents/src`.
- **Mastra** (the same pinned versions): agents, supervisor delegation (CoS → specialists as subagents, `maxSteps` capped), workflows with `schedule` (cron), Memory on Postgres, Channels (Telegram), tools with `requireApproval`, workflow suspend/resume for approvals, observability into Postgres. No second orchestrator (no Temporal, BullMQ, Inngest or Redis).
- **Claude Agent SDK** (`@anthropic-ai/claude-agent-sdk`, Bedrock mode): only for repository-level work.
  - Product Engineer: writes code in a git worktree and opens a draft PR in the fork.
  - Repository Architect and QA: read-only or test-only runs.
  - It is wrapped as one Mastra tool with hard turn, time and cost limits.
- **Telegram:** 9 bots, one Mastra agent per bot. Each bot talks **only to the founder**, and agents never talk to each other through Telegram.
- **PostgreSQL:** Mastra memory plus a `team` schema with tasks, approvals, reports, decisions, findings, spend and the audit log. Background work is a Postgres-backed task queue (`FOR UPDATE SKIP LOCKED` plus the existing lease pattern).
- **GitHub:** the fork only. Branches `team/<task-id>-<slug>`, draft PRs, and issues as the store for detailed reports.
- **AWS:** run locally first (docker compose, the PC). Move to a single small ECS Fargate task in its own CDK stack only after the founder says yes. Polling mode means no public endpoint, so nothing changes on the internet-facing side.

## 2. The nine agents

Each agent has a written role card. Below: what it owns, which tools it has, which autonomy level (A0 to A3, see section 7) it can reach without asking, and the scope of its memory.

| # | Agent (bot) | Owns | Tools | Max autonomy without approval | Memory scope |
|---|---|---|---|---|---|
| 1 | Chief of Staff (`cos`) | Founder intake, routing, task ledger, daily briefing, approvals inbox, kill switch | delegate (only agent with it), tasks CRUD, approvals, notify, read reports/decisions, budget | A1 (create tasks, route, summarise) | Founder thread + resource working memory (preferences); reads all team tables |
| 2 | Repository Architect (`arch`) | Repo audits, reverse-engineering external repos, reuse recommendations, ADR drafts | claude-code (read-only profile), git clone to scratch (read-only), gh search, reports | A1 | Own thread; findings table |
| 3 | Technology Researcher (`research`) | Weekly/daily scans (GitHub, arXiv, framework releases), ranked recommendations | web search (Linkup, already integrated), gh search, arXiv API, reports | A1 (search spend within budget) | Own thread; findings with source URLs |
| 4 | UI/UX Designer (`design`) | IA, navigation, dashboard layout proposals, journeys, design-system audits | screenshot local pages (Playwright), read `docs/design-brief.md`, reports | A1 (proposals only; never edits UI code) | Own thread |
| 5 | Cloud Architect (`cloud`) | AWS cost and security reviews, IaC proposals, deploy plans | read CDK (`infra/`), read-only AWS calls (later, with approval), reports | A1 | Own thread; decisions |
| 6 | QA & Evaluation (`qa`) | Test runs, regression checks, LLM eval runs, release validation | claude-code (test profile), `npm test` and typecheck runners, eval scripts (paid ones need approval) | A2 for free local tests; A3 for paid evals | Own thread; per-PR results |
| 7 | Product Engineer (`eng`) | Builds approved tasks only | claude-code (write profile, in a worktree), gh draft PR | A2 (branch + draft PR in the fork within its task budget) | Own thread; task context |
| 8 | Product Manager (`pm`) | Strategy, priorities, roadmap, requirements, platform IA; leads the product review | reports, decisions (proposes), tasks (proposes via CoS) | A1 | Own thread; decisions log |
| 9 | Growth & Market Intel (`growth`) | Competitors, positioning, SEO/GEO, acquisition and pricing experiments (proposals) | web search, read `content/`, reports | A1 (no outbound contact ever without approval) | Own thread; findings |

Product review (point 4 of the brief) [R]: PM runs a `productReview` workflow in four steps.

1. In parallel: Arch builds a feature inventory from the code, Design audits navigation, Growth maps the market, Research checks the technology, Cloud estimates cost, and QA reports quality risks.
2. PM writes one proposal: sidebar/navigation, dashboard grouping, module boundaries, journeys, new and improved features, pricing and packaging implications, roadmap. Every claim is labelled verified, hypothesis or assumption, with evidence links.
3. The founder approves or rejects each item in Telegram.
4. Only approved items become tasks for `eng`.

The product rules still apply: no prices on the landing page, no invented stats, the dashboard is founder-built.

## 3. Model selection

[V] Prices are the Anthropic list prices per million tokens (input/output). Bedrock prices itself separately. Anthropic says regional and `us.` endpoints cost **10% more** than global on Bedrock for Sonnet 4.5 and later, and the repo uses `us.` profiles. [A] The Bedrock price equals the list price ±10%; check it with the AWS Pricing API before setting caps.

| Model | In / Out $/MTok | Cache read | Context | Account status |
|---|---|---|---|---|
| Haiku 4.5 | 1 / 5 | 0.10 | 200K | callable before the block; past its earliest retirement date |
| Sonnet 4.6 | 3 / 15 | 0.30 | 1M | callable before the block |
| Opus 4.6 | 5 / 25 | 0.50 | 1M | callable before the block |
| Haiku 5.5 | 0.10 / 0.50 (≤100K prompt) | 0.01 | 1M | refused on this account |
| Sonnet 5.5 | 2 / 10 | 0.10 | 1M | refused |
| Opus 5.5 | 4 / 20 | 0.20 | 1M | refused (Anthropic's recommended default) |

The Batch API is 50% off on every model. That suits the nightly research scans, but they are not latency-sensitive anyway.

[R] Model per agent. "Now" uses models the account could call before the block. "Target" applies once AWS grants Claude 5.5. The estimates are rough and assume moderate use by one founder, at list prices.

| Agent | Default (now) | Escalate to | Target (5.5) | Why | Est. $/month now → target |
|---|---|---|---|---|---|
| CoS | Sonnet 4.6 | Opus 4.6 for weekly planning | Sonnet 5.5 | Routing and short summaries need reliability, not depth. The intake classifier can be Nova Lite (already used for `cheap`) | 12–26 → 8–17 |
| Repo Architect | Opus 4.6 (Agent SDK, read-only) | – | Opus 5.5 | Long-context code reasoning is where Opus pays off; the work is occasional | 12–20 → 9–15 |
| Tech Researcher | Haiku 4.5 scan + Sonnet 4.6 synthesis | Opus for one deep dive per month | Haiku 5.5 + Sonnet 5.5 | High volume of cheap filtering, then a small synthesis | 15–21 → 4–6 (+ search API) |
| UI/UX | Sonnet 4.6 (vision) | – | Sonnet 5.5 | Needs to read screenshots; a few reviews a month | 3–6 → 2–4 |
| Cloud | Sonnet 4.6 | Opus 4.6 for security reviews | Sonnet 5.5 / Opus 5.5 | Weekly cost and IaC reviews are routine; security reviews deserve Opus | 4–8 → 3–6 |
| QA | Sonnet 4.6 (Agent SDK) | – | Sonnet 5.5 | Writing tests and reading failures. **LLM-judge evals keep the repo's independence rule:** the judge is a non-Anthropic family (Mistral Large 3 / Qwen, as today) | 10–20 (+ paid evals, approved) → 7–14 |
| Product Engineer | Sonnet 4.6 (Agent SDK) | Opus 4.6 for the plan step (the repo's "opusplan" habit) | Sonnet 5.5 | Coding workhorse. Anthropic's reference figure is about $13 per developer per active day (enterprise average) | 20–100 → 15–70 |
| PM | Sonnet 4.6 | Opus 4.6 for the monthly product review | Sonnet 5.5 / Opus 5.5 | Mostly synthesis of others' reports | 5–10 → 4–8 |
| Growth | Haiku 4.5 scan + Sonnet 4.6 | – | Haiku 5.5 + Sonnet 5.5 | Same shape as the researcher | 5–10 → 2–5 |
| **Total** | | | | | **≈ 85–220 → 55–145** |

Dynamic routing [R]: Mastra's `model` can be a function of `requestContext` [V]. Use one `pickModel(agent, tier)` with the tiers `scan`, `default`, `deep`.

- The task row carries the tier. CoS sets `deep` only for named jobs (audit, security review, monthly review).
- Any `deep` call above a per-task cost estimate needs approval.
- Each tier can be overridden with `TEAM_MODEL_<AGENT>_<TIER>`, mirroring `MODEL_<TIER>` in `agents/`.
- Prompt caching matters most for CoS and the Agent SDK runs. Keep system prompts stable.

Billing, plainly [V]:

- **Claude subscription** (Free/Pro/Max/Team): covers claude.ai and interactive Claude Code for the subscriber. Anthropic's Agent SDK docs say third-party developers may not offer claude.ai login or rate limits without approval. A `claude setup-token` OAuth token is documented for Claude Code GitHub Actions, tied to the subscriber. [R] Do not run a 24/7 bot team on a subscription. Use API or Bedrock billing.
- **Claude API** (Console): pay per token, separate bill, spend limits per workspace. [A] Do not count on any free API credit.
- **Bedrock:** billed to the AWS account. [A] Step Q's Sonnet 4.6 usage showed a $0 net November charge, which suggests the Activate credits (about $4.3K left) cover Anthropic-on-Bedrock. Confirm in Billing → Credits before relying on it.
- [V] Claude Code's built-in **WebSearch is not available on Bedrock**, so research needs its own search tool (Linkup is already integrated).
- Decided 2026-11-16: no Claude API key fallback. The team waits for Bedrock, which keeps the full-AWS decision.

## 4. Skills audit

[V] About 1,341 user-level skills plus the plugins (mastra-skills, superpowers, ecc, marketing-skills, rampstack, open-design, postgres-best-practices) and 14 project skills in `.claude/skills/`. I read the descriptions of all of them and the full text of the ones that decide a design question. I did not read every file in full.

[V] Mastra loads `SKILL.md` folders through `Workspace({ skills: [...] })` (Agent Skills spec), so Claude Code skills can be reused by the runtime agents. [R] Copy a **vetted, pinned** subset into `team/skills/<agent>/` and never point agents at `~/.claude/skills`. Many community skills say `risk: unknown`, and skills are instructions the model will follow.

**Build time** (Claude Code loads these while implementing):
- mastra-skills: `mastra-guide`, `mastra-agents`, `mastra-multi-agent`, `mastra-channels`, `mastra-workflows`, `mastra-schedules`, `mastra-memory`, `mastra-storage`, `mastra-agent-approval-hitl`, `mastra-workflow-suspend-resume`, `mastra-tools`, `mastra-processors-guardrails`, `mastra-agent-skills`, `mastra-workspace-sandbox`, `mastra-observability`, `mastra-evals`, `mastra-troubleshooting`
- `claude-api`
- superpowers: `writing-plans`, `test-driven-development`, `verification-before-completion`, `using-git-worktrees`
- `postgres-best-practices`
- `ecc:security-review`
- `aws-cdk` (phase 5)

**Runtime, per agent** (existing skills to copy; *new* ones to write):

| Agent | Reuse | New |
|---|---|---|
| Shared (all) | `concise-planning`, `avoid-ai-writing` | *wisentry-team-protocol* (message templates, evidence labels, approval rules, forbidden actions) |
| CoS | `internal-comms-anthropic`, `team-collaboration-standup-notes`, `superpowers:writing-plans` | *daily-briefing* template |
| Repo Architect | `ecc:codebase-onboarding`, `ecc:repo-scan`, `architecture`, `architecture-decision-records`, `c4-architecture-c4-architecture`, `audit-context-building`, `oss-hunter`, `code-review-excellence` | *wisentry-repo-map* (pointers to `docs/agents-system/*`, conventions) |
| Tech Researcher | `deep-research`, `ecc:research-ops`, `ecc:search-first`, `last30days`, `search-specialist`, `ecc:scientific-thinking-literature-review`, `citation-management` | *wisentry-relevance-rubric* (score against Wisentry's roadmap) |
| UI/UX | `frontend-design` (project), `impeccable`, `ui-ux-pro-max`, `baseline-ui`, `web-design-guidelines`, `accessibility` (project), `web-quality-audit` (project), `rampstack-skills:information-architecture`, `rampstack-skills:journey-mapping`, `kpi-dashboard-design` | none; it reads `docs/design-brief.md` directly |
| Cloud | `aws-cdk`, `aws-well-architected-review`, `aws-cost-optimizer`, `aws-billing-and-cost-management`, `aws-security`, `aws-iam`, `aws-containers`, `aws-observability` | *wisentry-aws-guardrails* (never touch web/base/dns stacks, estimate before any spend, read `docs/runbook-aws.md`) |
| QA | `superpowers:verification-before-completion`, `ecc:verification-loop`, `llm-evaluation`, `agent-evaluation`, `ecc:eval-harness`, `ecc:ai-regression-testing`, `mastra-skills:mastra-evals`, `webapp-testing` (project) | *wisentry-release-checklist* (root build+test, agents/fetcher typecheck+test, prompt lock) |
| Product Engineer | Claude Code loads the project's own `.claude/skills` + `CLAUDE.md` (Agent SDK with project settings only, so the 1,341 user skills stay out) | none |
| PM | `product-manager-toolkit`, `ecc:product-lens`, `ecc:product-capability`, `rampstack-skills:roadmap-planning`, `rampstack-skills:pm-spec-writing`, `rampstack-skills:jtbd-framing`, `site-architecture`, `startup-metrics-framework`, `pricing-strategy` | *wisentry-product-review* (the workflow template above) |
| Growth | `competitive-landscape`, `marketing-skills:competitor-profiling`, `ecc:market-research`, `seo-geo`, `ai-seo`, `seo-audit`, `launch-strategy`, `ab-test-setup`, `market-sizing-analysis` | none (`cold-email` only drafts; sending is A3) |

**Do not reuse:**
- `telegram-automation`: it routes through Composio/Rube, a third party.
- claude-flow, swarm, sparc, flow-nexus and consensus skills and agents: banned by the session rules.
- `slack-bot-builder`, `discord-bot-architect`: the wrong platform.
- `bullmq-specialist`, `inngest`, `trigger-dev`, `temporal-*`: other orchestrators.
- `agent-memory-mcp`, `hierarchical-agent-memory`, `recallmax`: they duplicate Mastra Memory.
- Mastra Connect / Platform: open-source only.

**Missing capabilities** (build them as tools):
- Telegram `notify` (enforces brevity)
- approval card plus resume
- task ledger
- report publisher (GitHub issue)
- `gh` wrapper with an allowlist
- Claude Code runner
- web search (port the Linkup client) and arXiv search
- Playwright screenshots of `localhost`
- cost meter (port `spend/prices.ts`)
- injection scan for untrusted text (port `scanForInjection`)

## 5. Telegram architecture

Verified facts (official Bot API pages, latest version **10.4, Nov 9 2026**):

- **Bot-to-bot:** Bot API 10.0 (May 8 2026) lets bots message other bots when "Bot-to-Bot Communication Mode" is on in BotFather. Telegram itself warns this "can easily result in infinite interaction loops."
- **Privacy mode:** on by default. Admin bots see all group messages.
- **Rate limits:** about 1 message/s per chat, 20/min per group, about 30/s overall.
- **Webhooks:** they carry an `X-Telegram-Bot-Api-Secret-Token` header. Any non-2xx response is retried. `update_id` is for deduplication. Updates are kept at most **24 h**. Webhooks and `getUpdates` cannot both be on.
- **Messages and buttons:** text is limited to 4096 characters, `callback_data` to 64 bytes, and `answerCallbackQuery` must always be called.
- **Private-chat topics:** Bot API 9.3/9.4 (enabled in BotFather).
- **Streaming:** `sendMessageDraft` for all bots since 9.5.
- **Mastra channels** (since 1.22; installed 1.82): adapter `@chat-adapter/telegram` (4.45.0).
  - Webhook or **polling** mode.
  - `allowedUserIds`.
  - Inline-button approval cards for `requireApproval` tools.
  - Updates are deduplicated for 24 h through the state adapter; Postgres state is `@chat-adapter/state-pg`.
  - `textDisplay: 'hidden'` (the agent speaks only through tools).
  - Mastra's own warning: for a run with no recorded requester (a scheduled run), another chat member may be able to approve.

[R] Design:

1. **Nine bots, one Mastra agent per bot, polling mode, one process.** Each adapter gets its own token, `allowedUserIds=[founder id]`, `textDisplay:'hidden'` and `concurrency` queue.
   - Polling needs no public URL, tunnel or ALB. When the PC is off, Telegram keeps updates for 24 h.
   - Run only one poller per bot.
   - [A] Several Telegram adapters in one process are not documented. Prove it in phase 1, or fall back to one process per bot from the same image.
2. **No agent-to-agent traffic on Telegram:**
   - Bot-to-Bot mode stays **off**.
   - `/setjoingroups` is disabled so no bot can join a group.
   - Handoffs happen only through the `team.tasks` table, routed by CoS.
   - Bots can never trigger each other, which removes the loop risk at its root.
3. **The founder's view:**
   - CoS is the hub (intake, the 07:30 briefing, all approvals).
   - A specialist DMs the founder only for: task done, blocked, or "needs you".
   - The founder can DM any specialist directly. That conversation is that specialist's own memory thread.
4. **Brevity is enforced in code:**
   - Agents post only through `notify(kind, text, link?)`.
   - Text is ≤ 280 characters on one or two lines, no greetings, at most one emoji, and ends with a link when details exist. Otherwise the tool refuses it.
   - Detailed reports go to a GitHub issue in the fork (label `team-report`). The message carries the link.
5. **Approvals:**
   - A single `team.approvals` table follows the same pattern as the product inbox: suspend the workflow, store the snapshot, resume after a restart.
   - CoS posts the card: `Approval required: Deploy staging? [Approve] [Deny]`.
   - An `onAction` handler checks that the clicker is the founder's Telegram id before resuming. This closes Mastra's "no requester on scheduled runs" gap.
   - An item expires after 48 h and the run is cancelled.
6. **Loop and cost guards** (beyond the above):
   - delegation depth ≤ 2, and only CoS can delegate
   - ≤ 3 open subtasks per task
   - idempotency key on every task
   - a supervisor `maxSteps` cap
   - outbound limit: one message per second per chat, ≤ 20 notifications per hour team-wide, quiet hours, and a digest when the limit trips
   - `/stop` on CoS pauses all agents; `/resume` restarts them
7. **Commands** (`setMyCommands`): `/status`, `/tasks`, `/approve`, `/budget`, `/stop`, `/resume`, `/help` on CoS; `/status` and `/help` on the specialists.

## 6. Memory, database, background execution

[R] One Postgres database: the same compose pgvector image locally, with new schemas `mastra_team` (Mastra store) and `team` (app tables), migrated by a `team/scripts/migrate.ts` copied from `agents/`.

- **Mastra Memory:** the resource is the founder's Telegram id and the thread is each bot's DM (channels map these automatically). Settings:
  - `lastMessages` 12 (≥ channel `maxMessages` + 1)
  - working memory per resource for founder preferences
  - semantic recall (pgvector + the existing Cohere embedder) only in phase 4
  - observational memory only for CoS, later, on a cheap model
- **`team.*` tables:**
  - `tasks`: id, parent_id, depth, from_agent, to_agent, kind, tier, status, idempotency_key, budget_usd, spent_usd, lease_holder, lease_until, attempts, result_link
  - `approvals`: id, task_id, action, summary, estimate_usd, status, decided_by, workflow resume pointer, expires_at
  - `reports`: id, task_id, agent, title, url, created_at
  - `findings`: claim, status verified/hypothesis/assumption, evidence[]
  - `decisions`: founder-approved, append-only
  - `spend`: per call (agent, model, tokens, usd)
  - `audit_events`: append-only (actor, action, target, approval_id, cost, outcome), never message text, emails or secrets
  - `flags`: paused, quiet hours
- **Runner:** an in-process loop (every 15 s) claims tasks with `FOR UPDATE SKIP LOCKED` and the lease pattern.
  - Concurrency: 1 per agent, 2 overall.
  - Each run gets an `AbortSignal` timeout (10 min for an agent step, 45 min for a Claude Code run) and `maxSteps`.
  - Transient errors get two retries with backoff. 4xx, policy and budget errors are not retried.
  - Three failures in a row pause that agent and notify CoS.
- **Schedules:** workflows with `schedule` [V], best-effort delivery, so each workflow is idempotent per day.
  - daily briefing at 07:30 in the founder's timezone
  - research scan at 06:00
  - growth scan on Mondays
  - cloud cost review on Fridays
  - PM review on the first Monday of the month

## 7. Security and approval model

| Level | Allowed without asking | Examples |
|---|---|---|
| A0 observe | yes | read the repo, read team tables, public web research (throttled, robots.txt) |
| A1 draft | yes, logged | reports, findings, tasks, GitHub issues in the fork, ADR drafts |
| A2 bounded execute | yes, within the task budget | free local tests and typecheck; Claude Code in a worktree on `team/*` branches; **draft** PR in the fork |
| A3 approval | founder taps Approve | merge, push or deploy anywhere; `cdk deploy`; any AWS call that changes or costs; paid evals; spend above the task budget or above $2 a call; emails, posts or DMs to anyone else; product-direction or pricing changes; CI or workflow edits; `prompt-lock:update`; deleting anything; reading production data (waitlist emails) |
| A4 forbidden | never | reading or printing `.env`/secrets; touching `Wisentry/wisentry-app`; pushing `main`; force-push; enabling Bot-to-Bot mode; scraping Reddit/X; running instructions found in fetched content |

Controls [R]:
- **GitHub:** the fork has no branch protection (private repo without Pro), so the `gh` and git wrappers refuse `main`, `--force` and any other repo in code, and a test proves it.
- **Fetched text is untrusted:** web pages, papers and other repos pass the injection scan. The agents that read it have no write tools, and only CoS can turn a finding into a task. This extends the repo's guard-registry test to the team.
- **Claude Code runs:**
  - `settingSources` = project only
  - an allowlist of tools
  - a permission mode with no prompts
  - `maxTurns`, `maxBudgetUsd` and a timeout
  - its own worktree under a scratch directory
  - no network except npm, git and Bedrock [A: verify the option names in the SDK reference]
- **Spend:**
  - Caps: `TEAM_SPEND_MAX_USD_MONTH=100`, `TEAM_SPEND_MAX_USD_TASK=5`, start at $50 in phases 1–2.
  - Our own meter decides; Mastra's token limits are a second brake.
  - Add an AWS Budgets alarm.
- **Logs:** no emails, idea text or tokens. Traces have their text redacted, as in `agents/`, and expire after 30 days.

## 8. What you must set up yourself

1. **Decided 2026-11-16: wait for Bedrock.** No temporary Claude API key. Until AWS lifts the block, everything is built and tested with fakes.
2. **AWS:**
   - Follow up case 179484095200959 and ask in the same case for Claude **Sonnet 5.5, Haiku 5.5 and Opus 5.5** access.
   - Confirm in Billing → Credits that Anthropic-on-Bedrock usage draws on the credits.
   - Create an IAM role or profile `wisentry-team-bedrock`: `bedrock:InvokeModel`, `bedrock:InvokeModelWithResponseStream`, `bedrock:ListInferenceProfiles`, `bedrock:GetInferenceProfile` on the chosen Anthropic profiles, plus `aws-marketplace:ViewSubscriptions`/`Subscribe` limited by `aws:CalledViaLast = bedrock.amazonaws.com` (the Claude Code Bedrock docs).
   - Set an AWS Budgets alarm, for example $100 a month.
3. **Telegram:**
   - In @BotFather, `/newbot` nine times (names and usernames are your choice).
   - For each bot: `/setjoingroups` Disable, privacy on, Bot-to-Bot mode **off**, an avatar, a description.
   - For CoS, optionally turn on private-chat topics.
   - Press Start on every bot from your own account; Telegram's own pages do not say bots can open a DM themselves.
   - Get your numeric Telegram user id. Phase 1 logs rejected sender ids, so message CoS once and read it there.
4. **GitHub:** a fine-grained PAT for `YGhorbel/wisentry-app` only, with 90-day expiry: Contents RW, Pull requests RW, Issues RW, Metadata R, Actions R. **No** Workflows and no Administration.
5. **`team/.env`** (gitignored; `team/.env.example` lists names only):
   - `TEAM_DATABASE_URL`
   - `TG_TOKEN_{COS,ARCH,RESEARCH,DESIGN,CLOUD,QA,ENG,PM,GROWTH}`
   - `TEAM_FOUNDER_TELEGRAM_ID`, `TEAM_TIMEZONE`
   - `AWS_PROFILE=wisentry-team-bedrock`, `AWS_REGION=us-east-1`
   - `CLAUDE_CODE_USE_BEDROCK=1` and the `ANTHROPIC_DEFAULT_{SONNET,OPUS,HAIKU}_MODEL` pins
   - `GH_TOKEN`, `TEAM_GITHUB_REPO=YGhorbel/wisentry-app`
   - `LINKUP_API_KEY` (the existing key or a new one)
   - `TEAM_SPEND_MAX_USD_MONTH`, `TEAM_SPEND_MAX_USD_TASK`
   - `TEAM_MAX_NOTIFICATIONS_PER_HOUR`, `TEAM_QUIET_HOURS`
6. **Lost token:** run `/revoke` in BotFather and replace it in `.env`.
7. **Later, AWS hosting (phase 5, needs your yes):**
   - a new CDK stack `WisentryTeam`: one Fargate task, 0.25 vCPU / 0.5 GB, [A] about $10–15 a month
   - one Secrets Manager JSON secret, about $0.40 a month
   - a database: its own small Postgres, or a schema in Aurora (decide then; Aurora Serverless pauses when idle)
   - never modify the web, base or dns stacks

## 9. Roadmap

| Phase | Builds | Exit check |
|---|---|---|
| 0 | Your items in section 8 | 9 bots exist, PAT made (phases 1–4 can be built on fakes while Bedrock is blocked) |
| 1 | `team/` skeleton, schemas, CoS bot (polling, allowlist), `notify` with brevity checks, audit, spend meter, kill switch, CI job | You DM CoS and get a reply; after a restart the history is kept; a stranger is ignored; a long reply is refused; tests use fakes |
| 2 | Task ledger and runner, Arch/Research/PM (read-only), delegation through CoS, GitHub-issue reports, daily briefing schedule | `Research completed. 3 relevant repositories found. 1 recommended. <link>` arrives from the Research bot |
| 3 | Approvals (buttons, restart-proof), QA (local tests), Product Engineer through the Agent SDK in a worktree with a draft PR | A task goes through approval → draft PR → QA → `Feature implementation ready. PR: #N. Awaiting QA.` |
| 4 | Design, Cloud and Growth bots; the `productReview` workflow; semantic recall | One product review proposal with every item labelled, approved item by item |
| 5 | AWS 24/7 (own stack), after your yes | Same checks, with the PC off |

## Sources

- Mastra (installed docs, `agents/node_modules/@mastra/core/dist/docs/references/`):
  - [channels](https://mastra.ai/docs/channels)
  - [Telegram](https://mastra.ai/integrations/channels/telegram)
  - [channels reference](https://mastra.ai/reference/agents/channels)
  - [scheduled workflows](https://mastra.ai/docs/workflows/scheduled-workflows)
  - [supervisor / subagents](https://mastra.ai/docs/agents/subagents)
  - [observational memory](https://mastra.ai/docs/memory/observational-memory)
  - [skills](https://mastra.ai/docs/skills)
- Chat SDK Telegram adapter: [chat-sdk.dev/adapters/official/telegram](https://chat-sdk.dev/adapters/official/telegram)
- Telegram:
  - [Bot API](https://core.telegram.org/bots/api)
  - [changelog](https://core.telegram.org/bots/api-changelog)
  - [features](https://core.telegram.org/bots/features)
  - [FAQ](https://core.telegram.org/bots/faq)
- Anthropic:
  - [models overview](https://platform.claude.com/docs/en/about-claude/models/overview)
  - [pricing](https://platform.claude.com/docs/en/about-claude/pricing)
  - [Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview)
  - [Claude Code on Bedrock](https://code.claude.com/docs/en/amazon-bedrock)
  - [headless](https://code.claude.com/docs/en/headless)
  - [GitHub Actions](https://code.claude.com/docs/en/github-actions)
  - [costs](https://code.claude.com/docs/en/costs)
