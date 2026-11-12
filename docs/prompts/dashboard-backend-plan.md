# Plan-mode prompt: next steps V1 and V2 (dashboard data layer, AI visibility core)

Paste everything below the line into a new session started in plan mode, in `/home/yassinegprd/wisentry/wisentry-app`. Suggested session settings: Opus 5.5, high effort. The session also needs read access to `~/elmo` (add it as an extra directory).

---

Plan only: write a plan, then stop for my approval. Don't edit code, push, open PRs, run migrations or spend on paid providers before I approve.

## Where we are (checked 2026-11-11)

**Repos and remotes: read this first.**
- `origin` is my fork, `YGhorbel/wisentry-app`. `upstream` is the org repo, `Wisentry/wisentry-app`.
- **All work stays in my fork.** Never push to, open PRs in, or merge into `upstream`/`Wisentry/wisentry-app`. Its `main` is `22d1324` and stays untouched for now.
- `gh` defaults to the org repo, so every `gh pr` and `gh api` command must say `--repo YGhorbel/wisentry-app` (or `repos/YGhorbel/wisentry-app/...`). `gh pr edit` fails on a "Projects (classic)" error: use `gh api -X PATCH repos/YGhorbel/wisentry-app/pulls/N` instead.

**Build order.** Read section 6 of `docs/agents-system/05-career-ops-reuse.md` (committed on `feat/dashboard-ui`). This plan covers its steps V1 and V2, plus the small leftover items of F0 (below).

V3 (citations, opportunities, fan-out), brick 7 (report) and S1 (SEO) come later. Name what V2 must leave ready for them, but don't plan them in detail.

**Agents backend (bricks 1 to 5c): done and on `main` of my fork** (`7da90c4`, CI green; the Deploy workflow is skipped on the fork).
- Merged as PRs #2 to #9 in the fork, with merge commits. Two CI fixes went in on the way: `vite` added as a dev dependency in `agents` and `fetcher`, and longer vitest timeouts in `agents`.
- Status and findings: `docs/agents-system/04-build-order.md` section 8 onwards.
- Design: `docs/agents-system/01-architecture.md` and `02-agent-design.md`.
- What exists: Mastra server, Postgres with pgvector, Brief (`agents/src/brief/schema.ts`), onboarding, evidence ledger and Verifier, Listener, insight modes, Linkup client and enrichment, run budgets.
- CI (`.github/workflows/ci.yml`) runs only on PRs aimed at `main` and on pushes to `main`. Retargeting or marking a PR ready does not start it: close and reopen the PR.

**Dashboard (`feat/dashboard-ui`): committed, merged with `main`, and pushed to my fork** (lint, 175 tests and build pass). I'm building the UI myself, so **don't redesign or restyle anything**.
- **Sections:** Mentions, Answers, Sources, Searches, SEO and Settings (`src/lib/dashboard/sections.ts`), with about 30 widgets (`widget-registry.ts`).
- **Data:** all sample, in `src/lib/dashboard/data.ts`, `content.ts`, `seo-data.ts`, `visibility.ts` and `share-of-voice.ts`.
- Your batches branch from `feat/dashboard-ui`. Stack them, one branch and one PR per batch, targeting the previous branch. Merge with merge commits, never squash.

**Elmo (`~/elmo`) is inspiration only.** It's an open-source AI-visibility platform under MIT. Study it to understand the domain:
- the data model in `packages/lib/src/db/schema.ts`;
- the worker jobs in `apps/worker/src/jobs/`;
- metrics in `packages/lib/src/report-metrics.ts` and `rollups/`;
- the mention judge in `packages/lib/src/mention-judge/`;
- provider targets in `packages/lib/src/providers/`;
- the API shape in `packages/api-spec/src/openapi.json`.

We **don't copy its code and don't run it as a service**. We build our own version on our stack (Mastra, Postgres, Next 16, npm, Node 22), with our own changes. If the plan ever proposes copying a snippet, it must say so and keep Elmo's MIT notice in that file. Record that inspiration credit in the plan and in `docs/handoff.md`.

**SEO is built in-house later (S1).** In V1 it stays on sample data behind the same contract.

## What the plan must settle

### F0 leftovers (small; git steps need my OK)

1. **The two open 5c follow-ups.** Read `04` section 14 and the brick 5c plan. Say whether to do them now or after the review-site answer.
2. **Small items from `05` section 2.3:** P1 (reasons registry, `agents/src/reasons.ts`), P4 (single-pass rule written into `02` section 8), P2 and C2 (Listener closure patterns, tracking-parameter strip). Say which belong before V2 (V2 uses P1) and which can wait.

### V1: dashboard data layer

3. **One server-side contract** the views read, keeping today's types where possible.
   - Two implementations: `sample` (today's data) and `live` (our backend), picked by env.
   - It lives in new files (for example `src/lib/dashboard/source/*` and `src/server/dashboard/*`). View imports are swapped last, in one small batch.
   - Cover 7/30/90-day ranges, model filters, loading, errors and caching under Next 16 `cacheComponents`. Read `node_modules/next/dist/docs/` first.
4. **Identity.** Today the session is the dev-only `getSession` (`dev-user` / `dev-project`), and real auth (D3) is open.
   - Map each project to its tracked brand.
   - Keep everything server-side.
   - Rate limit the routes.
   - Keep emails and customer text out of logs.

### V2: AI visibility core (inspired by Elmo)

5. **Jev research comes first, before any judge code.** Elmo judges mentions and sentiment with Jev, a model from TypeSafe (`typesafe.ai`; on OpenRouter as `typesafe/jev-1.13`). Find out:
   - what it is and who runs it;
   - its price per answer, terms and data retention;
   - whether access is direct or through OpenRouter only;
   - how it performs.

   Compare it with our own judge: a no-tool structured step on a model from another family, like the brick 4 Verifier judge. Design a small labelled set of AI answers (mentioned or not, sentiment, quoted passage) to score both. Recommend one, and never depend on a judge we can't replace. Put the research results in the plan, with sources and their dates.
6. **Data model in our Postgres.** Tracked brand, competitors, prompts and tags, runs per answer engine, extracted mentions with sentiment and quote, plus daily rollups. Cover:
   - which tables, and the migration number (the next free one after the bricks, applied with `agents/scripts/migrate.ts` or `npm run db:migrate`, never `drizzle-kit migrate`);
   - what is learned from Elmo's schema and what we change;
   - which fields V3 citations and fan-out will need, so V2 stores them now.
7. **Seeding from the Brief.** Brand, competitors and prompts come from the Brief (product, audience, problem, competitors, keywords, countries), using the existing onboarding and suggester. Settings pages write back.
8. **Answer-engine targets.**
    - Prefer official APIs with web search (OpenAI, Anthropic, Gemini, Perplexity) over scraping chat UIs. Scraping ChatGPT or AI Overviews through Bright Data and similar needs a terms check, like our Linkup flag 2a.
    - Write one manifest entry per target: id, terms status, price per run, cadence, freshness (P8).
    - A stub target makes development and CI free.
9. **Run engine.**
    - Mastra workflow plus schedule.
    - Quote each run, cap it with the run budget, and check before every paid call.
    - One lock per project (P5).
    - Idempotent when a schedule fires twice.
    - Drop reasons come from the registry (P1).
    - One model call per answer for the judge, structured output, quote checked against the answer text.
10. **Metrics** for visibility, share of voice, sentiment and position. Define each formula in writing first (Elmo's definitions are a reference, not the spec), then compute rollups in code. Feed the Mentions and Answers sections through V1.
11. **Evals and tests.**
    - Unit tests on fixtures with the network blocked.
    - The judge scored on the labelled set from point 5.
    - One capped real run on one brand, only after I approve the cost.

### For all of it

12. **Batches with exit checks** I can see, stopping after each one for my OK. Name the branch each batch works on.
13. **Risks:** terms of answer engines, provider cost, judge dependency, branch merge conflicts with my UI work, and the AWS deploy later (the agents server isn't deployed yet).

## Skills to load (only what the step needs)

**Planning session (now):**
- `superpowers:using-superpowers`, then `superpowers:writing-plans` for the plan file. `superpowers:brainstorming` only for real gaps: the docs already settle most decisions.
- `mastra-skills:mastra-workflows`, `mastra-structured-output`, `mastra-schedules`, `mastra-models` and `mastra-storage`, to check Mastra behaviour against the installed docs (`@mastra/core` 1.82) before the plan relies on it.
- `llm-evaluation` and `advanced-evaluation` to design the judge comparison (labelled set, agreement, Wilson intervals).
- `system-design-skills:back-of-the-envelope` for run cost, `system-design-skills:task-scheduling` for schedules and per-project locks, `system-design-skills:caching` for the dashboard cache.
- `postgres-best-practices` and `ecc:database-migrations` for the tables, rollups and migration.
- `kpi-dashboard-design` only to sanity-check how visibility, share of voice, sentiment and position are defined.
- `exa-search` for the Jev research: a small, bounded number of queries and fetches inline. **Do not use `deep-research` or any skill that spawns nested agents** (the single-pass rule in `05` section 2.3, P4).

**Implementation batches (later sessions):**
- `superpowers:test-driven-development` and `superpowers:verification-before-completion` on every batch; `superpowers:requesting-code-review` before each PR.
- `mastra-skills:mastra-workflows`, `mastra-agents`, `mastra-evals`, `mastra-processors-guardrails` for the run engine, judge and guards.
- `ecc:security-review` and `api-security-best-practices` for identity, the server-only key, rate limits and logging; `ecc:cost-aware-llm-pipeline` for budgets and quotes.
- `ecc:postgres-patterns` for the rollup queries.
- UI skills (`shadcn`, `frontend-design`, `react-best-practices`) are **not** needed: I own the UI.

**Avoid:** `create-pr`, `github:*`, `ecc:pr`, `ecc:prp-pr`, `git-pr-workflows-*` and `superpowers:finishing-a-development-branch`. They assume the org repo or open PRs by themselves; follow "Repos and remotes" and `CLAUDE.md` for git instead.

## Rules

- Follow `CLAUDE.md`: no invented stats; SAMPLE labels stay until data is live; files under 500 lines; `npm run lint && npm run build && npm test`; logs carry ids and counts only.
- No push, PR or merge without my OK, and only ever in my fork (see "Repos and remotes").
- Never read, print or commit `agents/.env` or any other `.env`. Add files to commits by explicit path, never `git add -A`.
- Model accuracy numbers on free test models are provisional (I'm waiting for paid models). Report them, but don't propose accuracy-tuning batches; list what must be re-run once paid models are chosen.
- Never paste secrets into the plan. A paid or live run needs my explicit OK on the cost first.
- Write the approved plan to `docs/superpowers/plans/`.
- Plain language and numbered steps. For each step, say whether it runs on my PC, in AWS or on the website, and give real values.
