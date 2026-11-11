# Plan-mode prompt: next steps F0, V1, V2 (consolidate, dashboard data layer, AI visibility core)

Paste everything below the line into a new session started in plan mode, in `/home/yassinegprd/wisentry/wisentry-app`.

---

Plan only: write a plan, then stop for my approval. Don't edit code, push, open PRs, run migrations or spend on paid providers before I approve.

## Where we are

**Build order.** Read section 6 of `docs/agents-system/05-career-ops-reuse.md` (uncommitted on `feat/dashboard-ui`). This plan covers its first three steps:
- **F0:** fix and consolidate.
- **V1:** dashboard data layer.
- **V2:** AI visibility core.

V3 (citations, opportunities, fan-out), brick 7 (report) and S1 (SEO) come later. Name what V2 must leave ready for them, but don't plan them in detail.

**Agents backend (bricks 1 to 5c).** All built on stacked branches that were never pushed: `feat/brick-1-mastra-skeleton` → `feat/brick-2-brief` → `feat/brick-2b-render-fetcher` → `feat/brick-3-onboarding` → `feat/brick-4-ledger` → `feat/brick-5-listener` → `feat/brick-6-insights` → `feat/brick-5c-linkup`.
- Status and findings: `docs/agents-system/04-build-order.md` section 8, on `feat/brick-5c-linkup`.
- Design: `01-architecture.md` and `02-agent-design.md` on the same branch.
- What exists: Mastra server, Postgres with pgvector, Brief (`agents/src/brief/schema.ts`), onboarding, evidence ledger and Verifier, Listener, insight modes, Linkup client and enrichment, run budgets.

**Dashboard (`feat/dashboard-ui`).** Mostly uncommitted. I'm building the UI myself, so **don't redesign or restyle anything**.
- **Sections:** Mentions, Answers, Sources, Searches, SEO and Settings (`src/lib/dashboard/sections.ts`), with about 30 widgets (`widget-registry.ts`).
- **Data:** all sample, in `src/lib/dashboard/data.ts`, `content.ts`, `seo-data.ts`, `visibility.ts` and `share-of-voice.ts`.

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

### F0: fix and consolidate (git work, every step needs my OK)

1. **The order to get bricks 1 to 5c onto `main`.**
   - Choose between one PR per brick in stack order and one combined PR, and recommend one.
   - Include what CI must prove: the agents test job has never run in CI.
   - Cover how `feat/dashboard-ui` (branched from `main`) then picks those bricks up.
2. **How I commit the dashboard UI first**, so V1 doesn't edit uncommitted files under me.
3. **The two open 5c follow-ups.** Read `04` section 14 and the brick 5c plan. Say whether to do them now or after the review-site answer.
4. **Small items from `05` section 2.3:** P1 (reasons registry, `agents/src/reasons.ts`), P4 (single-pass rule written into `02` section 8), P2 and C2 (Listener closure patterns, tracking-parameter strip). Say which belong in F0.

### V1: dashboard data layer

5. **One server-side contract** the views read, keeping today's types where possible.
   - Two implementations: `sample` (today's data) and `live` (our backend), picked by env.
   - It lives in new files (for example `src/lib/dashboard/source/*` and `src/server/dashboard/*`). View imports are swapped last, in one small batch.
   - Cover 7/30/90-day ranges, model filters, loading, errors and caching under Next 16 `cacheComponents`. Read `node_modules/next/dist/docs/` first.
6. **Identity.** Today the session is the dev-only `getSession` (`dev-user` / `dev-project`), and real auth (D3) is open.
   - Map each project to its tracked brand.
   - Keep everything server-side.
   - Rate limit the routes.
   - Keep emails and customer text out of logs.

### V2: AI visibility core (inspired by Elmo)

7. **Jev research comes first, before any judge code.** Elmo judges mentions and sentiment with Jev, a model from TypeSafe (`typesafe.ai`; on OpenRouter as `typesafe/jev-1.13`). Find out:
   - what it is and who runs it;
   - its price per answer, terms and data retention;
   - whether access is direct or through OpenRouter only;
   - how it performs.

   Compare it with our own judge: a no-tool structured step on a model from another family, like the brick 4 Verifier judge. Design a small labelled set of AI answers (mentioned or not, sentiment, quoted passage) to score both. Recommend one, and never depend on a judge we can't replace. Put the research results in the plan, with sources and their dates.
8. **Data model in our Postgres.** Tracked brand, competitors, prompts and tags, runs per answer engine, extracted mentions with sentiment and quote, plus daily rollups. Cover:
   - which tables, and the migration number (the next free one after the bricks, applied with `agents/scripts/migrate.ts` or `npm run db:migrate`, never `drizzle-kit migrate`);
   - what is learned from Elmo's schema and what we change;
   - which fields V3 citations and fan-out will need, so V2 stores them now.
9. **Seeding from the Brief.** Brand, competitors and prompts come from the Brief (product, audience, problem, competitors, keywords, countries), using the existing onboarding and suggester. Settings pages write back.
10. **Answer-engine targets.**
    - Prefer official APIs with web search (OpenAI, Anthropic, Gemini, Perplexity) over scraping chat UIs. Scraping ChatGPT or AI Overviews through Bright Data and similar needs a terms check, like our Linkup flag 2a.
    - Write one manifest entry per target: id, terms status, price per run, cadence, freshness (P8).
    - A stub target makes development and CI free.
11. **Run engine.**
    - Mastra workflow plus schedule.
    - Quote each run, cap it with the run budget, and check before every paid call.
    - One lock per project (P5).
    - Idempotent when a schedule fires twice.
    - Drop reasons come from the registry (P1).
    - One model call per answer for the judge, structured output, quote checked against the answer text.
12. **Metrics** for visibility, share of voice, sentiment and position. Define each formula in writing first (Elmo's definitions are a reference, not the spec), then compute rollups in code. Feed the Mentions and Answers sections through V1.
13. **Evals and tests.**
    - Unit tests on fixtures with the network blocked.
    - The judge scored on the labelled set from point 7.
    - One capped real run on one brand, only after I approve the cost.

### For all of it

14. **Batches with exit checks** I can see, stopping after each one for my OK. Name the branch each batch works on.
15. **Risks:** terms of answer engines, provider cost, judge dependency, branch merge conflicts with my UI work, and the AWS deploy later (the agents server isn't deployed yet).

## Rules

- Follow `CLAUDE.md`: no invented stats; SAMPLE labels stay until data is live; files under 500 lines; `npm run build && npm test`; logs carry ids and counts only.
- No push, PR or merge without my OK.
- Write the approved plan to `docs/superpowers/plans/`.
- Plain language and numbered steps. For each step, say whether it runs on my PC, in AWS or on the website, and give real values.
