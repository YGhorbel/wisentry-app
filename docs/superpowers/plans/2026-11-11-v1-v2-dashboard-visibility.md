# F0 leftovers, V1 dashboard data layer, V2 AI visibility core — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (native) or superpowers:subagent-driven-development, one batch per session. Steps use checkbox (`- [ ]`) syntax. Stop after every batch for the founder's OK.

**Goal:** The dashboard reads every section through one server-side contract (sample or live, by env), and the Mentions and Answers sections fill from our own scheduled AI-visibility runs (brand and competitors seeded from the Brief, answers from official answer-engine APIs, a replaceable mention judge, daily rollups).

**Architecture:** Next keeps rendering; a server-only source (`src/server/dashboard/`) returns today's view types for `(projectId, range, model)`, cached under `cacheComponents`. The live source asks the Mastra server for compact daily counts and computes the views in Next with written formulas. The agents package gains a `visibility/` module: tables in migration 0009, a Mastra workflow per project (lease lock, run key, quote before every paid call), a stub target for dev and CI, four official API targets behind a terms manifest, and a mention judge behind an interface (our own LLM judge first; Jev scored as a candidate).

**Tech stack:** Next 16 / React 19 (`cacheComponents`, `'use cache'`, `cacheTag`, `cacheLife`, `updateTag`), Mastra `@mastra/core` 1.82 (workflows, `mastra.schedules`, structured output), `ai` 7.0.163 with `@ai-sdk/*` providers, Postgres 17 + pgvector, zod 4.6.7, Vitest.

**Spec:** `docs/prompts/dashboard-backend-plan.md` (this request), `docs/agents-system/05-career-ops-reuse.md` sections 2.3 and 6, `04-build-order.md` sections 8 and 14, `02-agent-design.md` section 8. After approval this file is copied to `docs/superpowers/plans/2026-11-11-v1-v2-dashboard-visibility.md` (first step of batch 0).

**Inspiration credit:** Elmo (`github.com/elmohq/elmo`, MIT, "Copyright (c) 2026 Blue Whale Software, LLC"). We take ideas from its schema, worker jobs, metric definitions and judge design. **No code is copied.** If a later batch ever copies a snippet, that file gets Elmo's MIT notice in its header and the batch says so. The same credit goes into `docs/handoff.md` (batch 0).

---

## Context

Bricks 1 to 5c are on `main` of the fork. The dashboard UI (`feat/dashboard-ui`) runs on sample data only: 25 client components import `src/lib/dashboard/*.ts` directly and filter by `range` (7/30/90) and `model` from the URL (`shell.tsx:388-404`). Nothing on the server feeds it. 05 section 6 puts V1 (one data contract) and V2 (AI visibility, inspired by Elmo) next, so every later brick (V3 citations, 7 report, S1 SEO) plugs into the contract instead of into components. F0 left four small items.

## What was checked (2026-11-11)

**Repo**
- No `projects` table: `project_id` is `text` everywhere. Highest migration is `0008_insights_review.sql`, so V2 uses **0009**. `agents/scripts/migrate.ts` applies files in order under `pg_advisory_lock(727001)`.
- Locking today: the Listener uses a lease row (`listener_runs.lease_until`, `attempt`) plus `UNIQUE (project_id, run_key)`, not an advisory lock.
- Reusable pieces: `createBudget` (`agents/src/listener/budget.ts`), `wilson` (`agents/src/listener/stats.ts`), `familyOf` and `assertVerifierIndependent` (`agents/src/models.ts`), `spanExists` and `normalizeForQuote` (`ledger/checks.ts`, `brief/pipeline.ts`), the `defang` and judge pattern in `ledger/judge.ts`, `ensureListenerSchedule` (`listener/schedule.ts`), `resolveTrustedIdentity` (`agents/src/auth.ts`), and on the Next side `readAgentsClientConfig` (`src/server/agents/client.ts`), `createRateLimiter` (`src/server/agents/rate-limit.ts`) and `getSession` (`src/server/agents/session.ts`).
- Installed: `ai` 7.0.163, `@ai-sdk/openai` 4.0.109 and `@ai-sdk/anthropic` 4.0.97 (both transitive, both expose a web search tool).

**Next 16 docs** (`node_modules/next/dist/docs/`)
- Inside `'use cache'`, `cookies()`, `headers()` and `searchParams` fail. Read them outside and pass values as arguments.
- `updateTag` works only in Server Actions (read-your-own-writes). `revalidateTag` works elsewhere.
- `cacheLife` default: stale 5 min, revalidate 15 min.

**Mastra docs** (`agents/node_modules/@mastra/core/dist/docs/references/`)
- Schedules are best-effort: a fire can be skipped, and a retried publish can fire twice. So the workflow itself must be idempotent.
- `.foreach(step, { concurrency })` defaults to 1.
- Structured output is `agent.generate(..., { structuredOutput: { schema, jsonPromptInjection, errorStrategy, fallbackValue } })`, as in `ledger/judge.ts`.

**Elmo** (`~/elmo`)
- **Raw runs:** append-only, with derived mentions in their own table. Each judgement carries a version stamp, so history can be re-judged.
- **Pre-pass:** a whole-word regex over name, aliases and domains. Only the companies an answer names go to the judge.
- **Judge:** one Jev call per answer, with two questions per company: a 7-way verdict, and which candidate passage best shows the sentiment.
- **Quote and position:** the quote is a code-made sentence span. Position is the rank of the first regex hit, computed in code.
- **No fallback verdict:** an unjudged run counts in no figure.
- **Rollups:** 15-minute buckets, with a dirty-bucket outbox.
- **No retries on the paid ask job**, so a provider fan-out is never paid twice.
- **Run ceiling:** a daily ceiling per organisation.
- **Metric formulas:** see section V2-d below.

## Jev research (exa, 2026-11-11; 6 queries and fetches)

> **Outcome (2026-11-11):** no Jev credits, so Jev is not scored. **Laya**, an open model run locally, replaces it as the candidate in V2-e. This research stays as the reason the judge is a replaceable interface and the record of why Jev was considered.

| Question | Finding | Source (date) |
|---|---|---|
| What, who | "System One" decision model from **TypeSafe AI, Inc.** (San Francisco; founder Diogo Almeida), public since **15 Sep 2026**, "early access". It returns typed answers with probabilities (Choice up to 255 options, Score up to 10 levels, Noul yes/no; Box for images in 1.14). It **writes no text**, so it cannot return a quote. Our code must build the candidate passages. | typesafe.ai/blog/introducing-system-one-models-and-jev (15 Sep 2026); docs.typesafe.ai/models (read 11 Nov 2026) |
| Versions | `jev-1.14.0` (from 14 Oct 2026, alias `jev-latest`) and `jev-1.13.0`, which Elmo pins. Context is 64k per request and 32k per question. | docs.typesafe.ai/models (11 Nov 2026) |
| Price | **$0.042 per million input tokens; output free.** Elmo's replay script says about $0.0002 per run. At about 3k tokens per answer that is about $0.00013. | docs.typesafe.ai/models; openrouter.ai/typesafe/jev-1.13 (11 Nov 2026); `~/elmo/apps/worker/scripts/audit-replay.ts:13` |
| Access | Direct: `POST https://api.typesafe.ai/v1/systemone` with `TYPESAFE_API_KEY`. Through OpenRouter: `typesafe/jev-1.13` on OpenRouter's **Decisions API** (not chat completions), with TypeSafe as the only provider (p50 0.07 s, 3-day uptime 99.99%). | docs.typesafe.ai; openrouter.ai/typesafe/jev-1.13 (11 Nov 2026) |
| Terms, retention | **No training** on inputs or outputs (privacy policy updated 19 Nov 2025; help centre). Customers own inputs and outputs (Master Customer Agreement §4.1 and §4.2; **not read yet**). No fixed retention period: data is kept "as long as reasonably necessary", deletion is on request, and processing is in the **US**. **ZDR is contradictory:** the help centre says it is free for every organisation, while docs/legal and /enterprise say it is for enterprise customers. Telemetry (hashes, classifications, usage) is kept. | help.typesafe.ai articles; typesafe.ai/legal/privacy-policy; docs.typesafe.ai/legal; typesafe.ai/enterprise (read 11 Nov 2026) |
| Performance | No public benchmark exists on brand mentions in AI answers. Third-party results: **62% agreement with an answer key** (Sonnet 5 66%, n = 300 agent transcripts, kappa 0.24); **sentiment 78.7%** on held-out rows after threshold tuning (64% at naive thresholds, n = 150, one forum). English is its primary language, and it shades neutral text slightly negative. | while.ai blog (18 Sep 2026); aisocialapi.com (12 Oct 2026) |

**Our judge instead:** one no-tool structured step on an open-model family (not OpenAI, Anthropic, Google or Perplexity, so it never grades its own vendor), the same pattern as `ledger/judge.ts`. Now it runs on the free `ollama-cloud/nemotron-3-super` (the Verifier default); a paid model comes in step Q. Estimated cost on a cheap paid model is about $0.0003 to $0.0012 per answer. Either judge costs under 10% of one engine answer (about $0.02, section V2-c), **so we pick on accuracy, then on dependency risk.**

**Recommendation:**
1. Build the judge behind `MentionJudge`, with identical inputs and outputs for both implementations: candidate passages from code, then a 7-way verdict and a passage id per entity.
2. Ship our LLM judge as the default.
3. Score the candidates on the same labelled set in batch V2-e: Laya (open model on your PC, free) in place of Jev, since there are no Jev credits.
4. Switch the default only if Laya beats ours on mention F1 and on verdict accuracy, with Wilson intervals that don't overlap ours. A two-month-old single-vendor model never becomes the only judge. The LLM judge stays as the fallback.

## Global constraints

- Fork only: `origin` = `YGhorbel/wisentry-app`. Every `gh` call takes `--repo YGhorbel/wisentry-app` (or `repos/YGhorbel/wisentry-app/...`). Edit PRs with `gh api -X PATCH repos/YGhorbel/wisentry-app/pulls/N`. Never touch `upstream`.
- **No push, PR or merge without your OK.** Stacked branches, one PR per batch, merge commits, never squash. Add files by explicit path, never `git add -A`. Never read, print or commit any `.env`.
- Gates per batch:
  - **On your PC:**
    - root `npm run lint && npm run build && npm test`
    - `(cd agents && npm run typecheck && npm test)`
    - `(cd infra && npm test)` when infra changes
  - **CI does not run on stacked PRs** (it runs only on PRs aimed at `main`), so local gates are the evidence until the stack reaches `main`.
- Files under 500 lines. Logs carry ids, counts, durations and reason ids only: never emails, prompt text, answer text, brand names or idea text.
- No invented stats. SAMPLE labels stay on every section until its data is live. Sources, Searches and SEO stay sample through V2.
- Migrations: `agents/migrations/0009_visibility.sql` (plus `0010_*` only if needed), applied with `(cd agents && npm run db:migrate)`, never `drizzle-kit migrate`.
- A paid call or live run needs your explicit OK on the cost first. CI and default dev use the `stub` target and fake judges, with no network.
- Model accuracy on free models is provisional. Report it, don't tune it. Re-run list: section Q.
- Don't restyle or redesign UI. The only edits to `src/components/dashboard/*` are the data-import swaps in batch V1-c.
- Where things run: every batch runs on **your PC** (Docker Compose: `db`, `agents`, `web`). **Nothing runs in AWS**, and the agents server is not deployed. **The website** (wisentry.us) is unchanged: production keeps `DASHBOARD_SOURCE=sample`, and `/dashboard` stays noindex and disallowed.

## Review focus (failure modes no spec line tests; each gets a test in its owning batch)

1. **A schedule fires twice or a run is retried.** No prompt × engine is asked twice the same day, and no dollar is paid twice. Test in V2-c: `a double fire returns duplicate and makes zero target calls`.
2. **The brand name is an everyday word** ("Halo", "Notion"), or the answer only says "unlike Halo". The judge must say `other_meaning`, `no_info` or negative, not count a positive mention. Covered by labelled-set rows and by a V2-d unit test with a fake judge.
3. **Range or model filter with no data**, such as a 7-day range after a weekly cadence, or an engine that isn't enabled. Views must return `null` points and "no data", never 0% visibility. Test in V2-d: `a day without answers yields null, not 0`.
4. **The live agents server is down or slow** while you're on the dashboard. The page returns `status: "error"` within 5 s and never falls back to sample numbers labelled live. Test in V1-b.
5. **Answer text carries injection or huge markdown.** The judge input is defanged, capped at 20,000 characters, and given no tools. A stored quote is always `answer.slice(start, end)`. Tests in V2-d.

## Decisions for you at review (defaults shown; reject any)

1. **5c follow-ups.** The two items 05 marks "5c follow-up" are P2 and C2.
   - **P2: do it now** (batch 0). Dead-thread patterns cost nothing and don't depend on review sites.
   - **C2: close it.** The Listener's `canonicalUrl` (`listener/post.ts:67`) already drops the whole query string, and `normalizeUrl` (`brief/pipeline.ts:113`) strips `utm_*`, `fbclid`, `gclid` and `mc_eid`. V3 citations will reuse `normalizeUrl`.
   - **What waits for the review-site answer:** the probe of the 79 HTTP 400 review fetches, and the news adapter that was never reached because the earlier adapters spent the $0.50 ceiling (finding 73). Both need paid Linkup calls.
2. **P1 now, before V2** (V2 uses its ids). P4 is doc-only now, with the code in brick 8.
3. **The judge:** our LLM judge is the default; Laya (open, local) is scored against it in V2-e. Jev is not scored (no credits).
4. **Engines for the first real run:** OpenAI, Anthropic, Gemini and Perplexity through their official APIs with web search. **Google AI Overviews and any ChatGPT-UI scraping stay `blocked`** (Bright Data and similar need a terms check, like flag 2a). Known limit: API answers are not identical to the consumer apps.
5. **Cadence:** the stub target runs daily. Paid targets run **weekly** (Monday 07:00 UTC) until pricing is set; daily is about 4× the cost (envelope below).
6. **When data can't load:** the section page renders one plain sentence inside the existing frame, with no new styles: "Data is unavailable right now." You restyle it later.
7. **Settings write-back:** batch V2-b ships the Server Actions and the agents routes. **You wire them into your settings forms**; I don't touch the form markup.
8. **Timing of V1-c:** it touches about 15 of your component files, import lines and hook calls only. It runs after V1-b **on a day you say you've paused UI work**, after merging the latest `feat/dashboard-ui` into the stack.

---

## Batches (stacked; each stops for your OK)

| # | Branch (from the previous one) | What | Exit check you can see |
|---|---|---|---|
| 0 | `feat/v0-f0-leftovers` from `feat/dashboard-ui` | P1, P2, P4, C2 note, Elmo credit | Registry test green; dead-thread fixtures rejected; docs updated |
| V1-a | `feat/v1a-dashboard-contract` | Contract types, URL param parser, sample source | Sample source equals today's functions for every range × model |
| V1-b | `feat/v1b-dashboard-server` | Server loader, cache, env switch, live client, rate limit, logs | Loader tests; `DASHBOARD_SOURCE=live` refused in production |
| V1-c | `feat/v1c-view-swap` | Views read the contract | 175+ root tests pass; screenshots at 375 and 1440 match before and after |
| V2-a | `feat/v2a-visibility-schema` | Migration 0009, stores, lease lock | From-scratch migrate 0001 to 0009 on the compose db |
| V2-b | `feat/v2b-seed-settings` | Seeding from the Brief, prompt suggester, routes, Server Actions | 4 golden Briefs seed brand, competitors and prompts; a re-seed keeps your edits |
| V2-c | `feat/v2c-run-engine` | Target manifest, stub and API targets, workflow, schedule, budget | Stub run fills answers for 4 Briefs with network blocked; double fire is a duplicate |
| V2-d | `feat/v2d-judge-metrics` | Pre-pass, LLM judge, rollups, formulas, live views | Mentions and Answers render live from stub runs in dev |
| V2-e | `feat/v2e-judge-eval` | Labelled set (78 answers, with a hard-negation block), `eval:vis-judge`, Laya adapter (eval only, local, free) | Report with Wilson intervals by block; judge choice recorded in `04` section 16 |
| V2-f | `feat/v2f-live-run` | One capped real run (docs only) | Cost and counts recorded in `04` |

### Batch 0: F0 leftovers (`feat/v0-f0-leftovers`, your PC)

**Files:**
- Create:
  - `agents/src/reasons.ts`
  - `agents/tests/reasons.test.ts`
  - `docs/superpowers/plans/2026-11-11-v1-v2-dashboard-visibility.md` (this plan)
- Modify:
  - `agents/src/linkup/fetch-page.ts`, which gets gone-page patterns
  - `agents/tests/linkup-fetch-page.test.ts`, or the file that tests `fetchMarkdown`
  - `docs/agents-system/02-agent-design.md` §8
  - `docs/agents-system/05-career-ops-reuse.md` §2.3, for the C2 and P2 status
  - `docs/handoff.md`, for the Elmo credit
  - `04-build-order.md` §8, for the status row

**Interfaces (Produces):**
- `export const REASONS: readonly { id: string; kind: "drop" | "gap" | "refusal" | "stop"; label: string; when: string }[]`
- `export type ReasonId = (typeof REASONS)[number]["id"]`
- `export function toReasonId(s: string): ReasonId | "other"`
- `export function countByReason(ids: string[]): Record<ReasonId | "other", number>`

The ids are additive only, and stored values are never renamed. They come from these places:
- the existing strings: `stale`, `duplicate`, `viral`, `off_allowlist`, `blocked`, `injection_blocked`, `quote_not_in_post`, `guard_blocked`, `budget`, `daily_run_cap`, `answer_error`, `answer_fallback`, `wrong_claim_type`
- the `Rule` enum options in `ledger/schema.ts`
- the `MineDropRule` options in `insights/quotes.ts`
- the gap id `insufficient_evidence`, which brick 7 needs
- the new V2 ids: `no_candidate`, `quote_not_in_answer`, `judge_unavailable`, `judge_foreign_passage`, `target_terms_blocked`, `over_quote`, `monthly_cap`, `engine_error`, `engine_timeout`, `empty_answer`, `lease_lost`, `entity_not_tracked`

- [ ] **Step 1: tests.**
  - `every Rule option in ledger/schema.ts is a registered id`
  - `every MineDropRule option is registered`
  - `the gap reasons used in insights/workflows.ts and run.ts are registered`: export those literals as `INSIGHT_GAP_REASONS` and test the array.
  - `unknown labels count as "other" and are never merged`
  - `ids are unique and snake_case`
  - In the fetch-page tests: `a page whose text is "[deleted]", "[removed]", "this thread has been removed", "this post was deleted" or "page not found" (after ASCII-quote and diacritic folding) throws SourceError("gone") and is never evidence`, and `a locked thread with content is still returned`.
- [ ] **Step 2:** run `(cd agents && npx vitest run tests/reasons.test.ts tests/<fetch-page test>)`. Expected: FAIL.
- [ ] **Step 3: implement.**
  - Write `reasons.ts`.
  - In `fetch-page.ts`, add `const GONE = /…/i` next to `CHALLENGE`. It is applied after `normalizeForQuote`-style folding, only to pages under 3000 characters, and throws `SourceError("gone")`. If `SourceError` has no `gone` kind, add it to its union, and have the collect counter map it to `blocked` until brick 7.
- [ ] **Step 4: docs.**
  - `02` §8 gets the single-pass rule: *"A worker (workflow step or agent) runs once and returns. It never starts another workflow or agent and never calls a research skill. Only the Run Orchestrator starts workflows. A step that must wait for a person suspends with `{gate, detail, resume}`."*
  - `05` §2.3 C2 is marked closed (with the reason above), and P2 is marked done.
  - `handoff.md` gets the Elmo and career-ops credit lines.
  - Check `src/lib/dashboard/visibility.ts`, `share-of-voice.ts` and `components/dashboard/visibility-bar.tsx`, whose comments say "adapted from Elmo", against the Elmo sources. If any body is copied, add Elmo's MIT notice in a header comment (a comment-only change, which needs your OK at review). Otherwise reword the comment to "idea from Elmo (MIT)".
- [ ] **Step 5:** run the gates (agents typecheck and tests, root lint, build and test). Expected: all pass.
- [ ] **Step 6: commit.** Use `git add` with the explicit paths above, and the message `feat(agents): reasons registry, gone-page check, single-pass rule (F0)`. Stop for your OK before pushing.

### Batch V1-a: contract and sample source (`feat/v1a-dashboard-contract`, your PC)

**Files:**
- Create:
  - `src/lib/dashboard/source/types.ts`: client-safe, types only
  - `src/lib/dashboard/source/params.ts`
  - `src/lib/dashboard/source/sample.ts`
  - `tests/dashboard-source.test.ts`
- Modify: none. Today's modules stay as they are.

**Interfaces (Produces):**
```ts
// types.ts — reuse today's types; additive fields only
export type DashboardQuery = { projectId: string; range: RangeDays; model: ModelFilter };
export type SourceMode = "sample" | "live";
export type Sourced<T> =
  | { status: "ok"; mode: SourceMode; isSample: boolean; asOf: string; data: T }
  | { status: "empty"; mode: SourceMode; reason: "no_brand" | "no_runs" }
  | { status: "error"; mode: SourceMode; code: "unavailable" | "rate_limited" | "bad_data" };
export type CoreView = { brand: typeof BRAND; models: { id: ModelId; label: string }[]; competitors: { name: string; domain: string }[] };
export type MentionsView = { snapshot: Snapshot; promptRows: PromptVisibilityRow[]; totals: VisibilityTotals; share: { entries: ShareEntry[]; total: number }; prompts: PromptRow[] };
export type AnswersView = { answers: (Answer & { brandMentioned?: boolean })[] };
export type SourcesView = { /* today's CITATION_* and OPPORTUNITIES shapes, as typeof */ };
export type SearchesView = { /* FANOUT_* shapes */ };
export type SeoView = { /* SEO_* shapes */ };
export type SettingsView = CoreView & { prompts: PromptRow[]; tags: string[] };
export interface DashboardSource {
  core(projectId: string): Promise<Sourced<CoreView>>;
  mentions(q: DashboardQuery): Promise<Sourced<MentionsView>>;
  answers(q: DashboardQuery & { limit: number }): Promise<Sourced<AnswersView>>;
  sources(q: DashboardQuery): Promise<Sourced<SourcesView>>;   // sample until V3
  searches(q: DashboardQuery): Promise<Sourced<SearchesView>>; // sample until V3
  seo(q: DashboardQuery): Promise<Sourced<SeoView>>;           // sample until S1
  settings(projectId: string): Promise<Sourced<SettingsView>>;
}
// params.ts — same rules as shell.tsx:388-390
export function parseRange(v: string | string[] | undefined): RangeDays; // 7 | 90, else 30
export function parseModel(v: string | string[] | undefined): ModelFilter; // a MODELS id, else "all"
// sample.ts
export const sampleSource: DashboardSource; // wraps today's functions exactly; isSample: true
```
Range and model are filtered on the server for each query, so each payload holds only the current view (small), and the types stay exactly as they are today.

- [ ] **Step 1: tests.**
  - `sampleSource.mentions returns snapshot(range, model) for each of 3 ranges × 6 model filters` (deep-equal)
  - the same for `promptVisibilityRows`, `visibilityTotals` and `shareOfVoiceEntries`
  - `sampleSource.answers filters ANSWERS by model and caps at limit`
  - `every sampleSource result has isSample true`
  - `parseRange and parseModel match the shell rules for "7", "90", "30", "x", undefined and an array`
  - `types.ts imports nothing server-only`
- [ ] **Step 2:** run `npx vitest run tests/dashboard-source.test.ts`. Expected: FAIL.
- [ ] **Step 3:** implement the three files. Today's modules are untouched.
- [ ] **Step 4:** run the gates. Expected: PASS, with all 175 existing tests still green.
- [ ] **Step 5:** commit `feat(dashboard): data contract and sample source (V1-a)`. Stop.

### Batch V1-b: server loader, cache, identity, limits (`feat/v1b-dashboard-server`, your PC)

**Read first:** `node_modules/next/dist/docs/01-app/01-getting-started/08-caching.md`, `03-api-reference/01-directives/use-cache.md`, and `04-functions/{cacheTag,cacheLife,updateTag}.md`.

**Files:**
- Create:
  - `src/server/dashboard/config.ts`
  - `src/server/dashboard/source.ts`, which picks the source
  - `src/server/dashboard/live.ts`
  - `src/server/dashboard/rollup-schema.ts`, the zod schema for the agents reply
  - `src/lib/dashboard/source/compute.ts`, with pure formulas, filled in V2-d
  - `src/server/dashboard/load.ts`
  - `src/server/dashboard/log.ts`
  - `src/components/dashboard/data-provider.tsx`, a client context with no markup
  - `tests/dashboard-server.test.ts`
- Modify:
  - `src/server/config.ts` or `src/lib/build-env.ts`, for the production check

**Interfaces (Produces):**
- `readDashboardConfig(env): { source: SourceMode; agents: AgentsClientConfig | null }`. It reads `DASHBOARD_SOURCE`, which is `sample` (default) or `live`. **It throws when `live` is set and `DEPLOY_ENV === "production"`**, until brick 8 (D3), and when `live` is set without `AGENTS_URL` and `MASTRA_INTERNAL_TOKEN`.
- `createLiveSource(cfg, fetchFn = fetch): DashboardSource`.
  - It calls the agents routes from V2-b and V2-d with `authorization: Bearer`, `x-wisentry-user` and `x-wisentry-project` (the same headers as `src/server/agents/onboarding.ts`), and a 5 s timeout.
  - Replies are zod-validated. A bad shape gives `error/bad_data`; a timeout, 5xx or a refused connection gives `error/unavailable`.
  - Until V2-d, live `mentions` and `answers` return `empty/no_runs`, and `sources`, `searches` and `seo` delegate to `sampleSource` with `isSample: true`.
- `loadSection<K extends keyof DashboardSource>(section: K, query): Promise<Sourced<…>>` in `load.ts`.
  - It runs outside any cache. It calls `getSession(process.env)`, then the rate limiter (`createRateLimiter({ max: 120, windowMs: 60_000 })`, keyed by `userId`, which gives `error/rate_limited`), then the cached inner function, then `logDash`.
- Cached inner functions, one per section:
  - `async function cachedMentions(projectId, range, model) { 'use cache'; cacheTag(\`dash:${projectId}\`); cacheLife({ stale: 300, revalidate: 900, expire: 3600 }); … }`
  - Only plain values are arguments, and the session is never read inside.
  - **Only `status: "ok"` results are cached.** On an error result the inner function throws a private error; the outer function catches it and returns the error, so a transient outage is never cached for 15 minutes.
- `logDash(event: "dash_load", f: { projectId: string; section: string; status: string; ms: number; count?: number; code?: string })`. Any other key is a type error, and the test asserts it never logs a string field outside the list.
- `<DashboardDataProvider value={{ core, mentions?, answers?, sources?, searches?, seo?, settings? }}>` and `useDashboardData()`. These are not used until V1-c.

- [ ] **Step 1: tests.**
  - Config: `sample by default`, `live throws in production`, `live without agents config throws`.
  - Live source with fake fetch: `a 5 s timeout gives error/unavailable`, `a 500 gives error/unavailable`, `a malformed body gives error/bad_data`, `headers carry the session ids and the bearer`, `sources, searches and seo stay sample with isSample true`.
  - Load: `the 121st load in a minute gives rate_limited`, `logDash rejects unknown keys and never receives text`, `an error result is not cached` (call twice with the fake failing then succeeding; the second call must succeed).
- [ ] **Step 2:** run `npx vitest run tests/dashboard-server.test.ts`. Expected: FAIL.
- [ ] **Step 3:** implement. Add `import "server-only"` to every file in `src/server/dashboard`.
- [ ] **Step 4:** run the gates. `npm run build` must not report a "cookies/headers in use cache" error.
- [ ] **Step 5:** commit `feat(dashboard): server loader, cache and live client (V1-b)`. Stop.

### Batch V1-c: swap view imports (`feat/v1c-view-swap`, your PC, on the day you pause UI work)

**Files:**
- Modify:
  - the section pages `src/app/dashboard/{page,mentions,answers,sources,searches,seo}/page.tsx` and `settings/*/page.tsx`. Each one awaits `searchParams`, calls `parseRange` and `parseModel`, then `loadSection` for its sections, and renders `<DashboardDataProvider>` around today's tree, inside the existing `<Suspense>`.
  - the components that import data today: `board-widgets.tsx`, `chrome.tsx`, `mentions-section.tsx`, `section-frame.tsx`, `settings-view.tsx`, `overview-view.tsx`, `sentiment-view.tsx`, `visibility-view.tsx`, `share-view.tsx`, `responses-view.tsx`, `opportunities-view.tsx`, `fanout-view.tsx`, `citations-view.tsx`, `searches-section.tsx` and `seo-section.tsx`. Only their `@/lib/dashboard/*` data imports and call sites are replaced with `useDashboardData()` fields. JSX, classes and copy are unchanged.
  - the tests `tests/dashboard.test.tsx` and `tests/visibility.test.tsx`, which wrap renders in a provider fed from `sampleSource`.
- [ ] **Step 0:** merge the latest `feat/dashboard-ui` into the stack (a merge commit), then take screenshots of every section at 375 and 1440 px on sample data in the in-app browser, to keep as "before".
- [ ] **Step 1:** add the test `no component under src/components/dashboard imports data values from @/lib/dashboard/{data,content,seo-data,visibility,share-of-voice}`. Type and format-helper imports such as `formatShortDate`, `modelLabel` and `companyColor` stay allowed. Run it. Expected: FAIL.
- [ ] **Step 2:** swap the imports, one component per commit-sized step. Any non-ok status renders the single plain sentence from decision 6.
- [ ] **Step 3:** run the gates. All existing tests must pass. Take "after" screenshots at 375 and 1440: identical on sample data, and no horizontal scroll at 375.
- [ ] **Step 4:** commit `refactor(dashboard): views read the data contract (V1-c)`. Stop.

**V1 exit check:** every section renders through the contract on sample data, and the views are visually unchanged.

### Batch V2-a: schema, stores, lease (`feat/v2a-visibility-schema`, your PC)

**Migration `agents/migrations/0009_visibility.sql`** (all in schema `app`, `project_id text NOT NULL CHECK (length BETWEEN 1 AND 200)`):

| Table | Key columns | Notes (what we take from Elmo, what we change) |
|---|---|---|
| `vis_settings` | `project_id` PK; `engines text[]`; `cadence` (`daily` or `weekly`); `timezone`; `max_usd_run numeric(8,4)` (default 0.50); `max_usd_month numeric(8,2)` (default 10.00); `paused bool`; `seeded_brief_version int` | Elmo keeps `enabled_models` on its brand table. We keep one settings row per project. |
| `vis_entities` | `id` (`ent_`+20) PK; `project_id`; `kind` (`brand` or `competitor`); `name`; `domains text[]`; `aliases text[]`; `entity_key text` (canonical host or slug, the `competitorKey` from 05 §1.2); `source` (`brief`, `user` or `suggested`); `enabled` | One table for brand and competitors (Elmo has two), so mentions and rollups use a single id. A partial unique index allows one brand per project. `UNIQUE (project_id, entity_key)`. |
| `vis_prompts` | `id` (`prm_`+20); `project_id`; `text` (≤ 400 characters); `text_hash`; `tags text[]`; `system_tags text[]` (`branded` or `non_branded`); `source`; `enabled`; `language`; `country` | As in Elmo (user tags plus system tags). `UNIQUE (project_id, text_hash)`. |
| `vis_runs` | `id` (`vrun_`+20); `project_id`; `run_key`; `trigger` (`schedule` or `manual`); `status` (`running`, `done`, `failed`, `capped` or `cancelled`); `stop_reason` (a reason id); `attempt`; `quote jsonb`; `cost_usd numeric(12,6)`; `counts jsonb` (by reason id); timestamps | Copies the `listener_runs` shape. `UNIQUE (project_id, run_key)`. |
| `vis_answers` | `id` (`ans_`+20); `project_id`; `run_id`; `prompt_id`; `engine_id` (dashboard `ModelId`); `surface` (`api`; later `scraped`); `model_version`; `job_key` (UNIQUE with `project_id`); `asked_at`; `day date`; `status` (`ok`, `failed` or `skipped`); `reason_id`; `text` (≤ 20,000 characters); `text_hash`; `citations jsonb` (`[{url, title, domain, index}]`); `sources jsonb` (retrieved, not cited, when the API returns them); `search_queries text[]`; tokens; `cost_usd`; `judge_status` (`pending`, `judged` or `unjudged`); `judge_version` | Append-only, as in Elmo: text and status are never updated after insert. Citations and fan-out queries are stored now for V3, so V3 needs no re-ask. `surface` keeps API and scraped answers apart, as Elmo's `premium` filter does. |
| `vis_mentions` | PK `(answer_id, entity_id, judge_version)`; `project_id`; `verdict` (`positive`, `neutral`, `negative`, `mixed`, `other_meaning`, `other_company` or `no_info`); `mentioned bool`; `position smallint`; `quote_start int`; `quote_end int`; `quote text`; `judge_kind` (`llm` or `jev`); `judge_model`; `confidence real` | Normalised rows rather than Elmo's jsonb, so they can be queried and indexed. `judge_version` in the key lets history be re-judged and two judges compared. |
| `vis_daily` | PK `(project_id, day, engine_id, prompt_id, entity_id)`; `answers`, `mentioned`, `position_sum`, `positioned`, `positive`, `neutral`, `mixed`, `negative` (all int) | Daily grain instead of Elmo's 15-minute buckets, because runs are daily or weekly. Rebuilt per `(project_id, day)` in one transaction after each run. With one writer per project (the lease), no dirty outbox is needed. |
| `project_leases` | PK `(project_id, workflow)`; `holder text`; `lease_until timestamptz` | P5: the one lock helper. |

Indexes:
- `vis_answers (project_id, day)`
- `vis_answers (project_id, judge_status)`
- `vis_mentions (project_id, entity_id)`
- `vis_daily` is covered by its primary key for 90-day reads

**Interfaces (Produces):**
- `agents/src/lease.ts`:
  - `acquireLease(pool, projectId, workflow, holder, ttlMs): Promise<boolean>`, which runs `INSERT … ON CONFLICT DO UPDATE … WHERE lease_until < now() RETURNING holder`
  - `renewLease(...)`
  - `releaseLease(...)`
  - Why not `pg_advisory_lock`: a session lock pins one pooled connection for a run that lasts minutes, and a transaction lock ends with its transaction.
- `agents/src/visibility/store.ts`: an interface `VisStore` with `settings`, `entities`, `prompts`, `claimRun`, `finishRun`, `jobDone(jobKey)`, `insertAnswer`, `pendingAnswers`, `writeMentions`, `rebuildDaily(projectId, day)`, `readRollups(projectId, fromDay)`, `readAnswers(projectId, {fromDay, engine?, limit})` and `monthSpendUsd(projectId, month)`.
- Implementations: `memoryVisStore()` in `store-memory.ts` and `pgVisStore(pool)` in `store-pg.ts`.

- [ ] **Step 1: tests.**
  - With the memory and pg stores (pg only when `DATABASE_URL` is set, otherwise skipped, as today):
    - `claimRun with the same run_key twice returns duplicate`
    - `insertAnswer with an existing job_key is ignored`
    - `rebuildDaily is idempotent: twice gives the same rows`
    - `vis_answers text cannot be updated`: a trigger rejects UPDATE of `text`
    - `a second brand for a project is rejected`
  - Lease:
    - `a live lease blocks a second holder`
    - `an expired lease is taken over`
- [ ] **Step 2:** run them. Expected: FAIL.
- [ ] **Step 3:** implement the migration and stores.
- [ ] **Step 4:** on your PC, run `docker compose up -d db`, then `(cd agents && DATABASE_URL=… npm run db:migrate)` on a fresh volume. Expected: 0001 to 0009 applied, then the store tests pass against pg. Use throwaway project ids `smoke-<random>`.
- [ ] **Step 5:** run the gates, then commit `feat(agents): visibility schema, stores and project lease (V2-a)`. Stop.

### Batch V2-b: seeding from the Brief, settings routes (`feat/v2b-seed-settings`, your PC)

**Interfaces (Produces):**
- `seedFromBrief(store, brief: Brief, deps: { suggestPrompts }): Promise<{ entities: number; prompts: number; skipped: Record<ReasonId, number> }>` in `agents/src/visibility/seed.ts`.
  - **Uses only fields whose status is not `missing`.**
  - **Brand:**
    - The name comes from `product`.
    - The domain comes from `sourceUrl`'s host.
    - Aliases are the name plus its host label, for example `lumen` from `lumen.example`.
  - **Competitors:** from `competitors`. Each becomes an entity with `entity_key` = canonical host if the value parses as a host, else a slug.
  - **Prompts:**
    - **Templates in code:** for each of up to 5 `keywords`, `best {keyword}` and `{keyword} for {audience}` when `audience` is present. Add `{product} vs {competitor}` for up to 3 competitors.
    - **Suggester output:** up to 10 prompts from `suggestPrompts`.
    - **Limits:** at most 20 prompts in total, de-duplicated on `text_hash`.
    - **Language and country:** each prompt carries the Brief's first language and country.
  - **Re-seeding:** it adds what is new and never edits or deletes `source = 'user'` rows. A re-seed on a new Brief version only adds.
- `createPromptSuggesterAgent(model)` and `makeSuggestPrompts(agent)` in `agents/src/visibility/prompt-suggester.ts`.
  - Same pattern as `brief/agents/suggester.ts`: a no-tool step with `maxSteps: 1` and the `cheap` tier.
  - The Brief fields go inside defanged tags.
  - Output is `{ prompts: string[≤10] }`, and each prompt is 5 to 120 characters.
  - Prompts must read as a person asking an assistant and must not name the brand. Branded prompts come from the templates and get `system_tags: ['branded']`.
- Agents routes in `agents/src/visibility/routes.ts`, registered in `src/mastra/factory.ts`. All need the bearer token plus `x-wisentry-user` and `x-wisentry-project` (`resolveTrustedIdentity`). Bodies are zod-validated, and each route is limited to 30 writes a minute per project in memory.
  - `POST /visibility/seed` seeds from the latest Brief.
  - `GET /visibility/settings`
  - `PATCH /visibility/settings` sets engines, cadence, paused and caps. Engines must be in the manifest and not `blocked`.
  - `POST`, `PATCH` and `DELETE /visibility/entities/:id`. Deleting the brand is refused.
  - `POST` and `PATCH /visibility/prompts/:id`
- Next Server Actions in `src/app/dashboard/settings/actions.ts`: `updateVisSettings`, `saveEntity`, `removeEntity`, `savePrompt` and `setPromptEnabled`.
  - Each one: `getSession`, then the rate limit (20 a minute), then the agents call, then `updateTag(\`dash:${projectId}\`)`.
  - Each returns `{ ok: true } | { ok: false; code }`. **You wire them into your forms.**
- The live source's `settings()` and `core()` now read `GET /visibility/settings`.

- [ ] **Step 1: tests** (fake suggester; `tests/helpers/insight-fakes.ts` `scriptedModel`).
  - `the 4 golden niche Briefs seed 1 brand, their competitors and 8 to 20 prompts`
  - `missing fields are skipped`
  - `a re-seed keeps user-edited prompts and entities`
  - `suggested prompts naming the brand are dropped as branded_suggestion`. If this is a new reason id, register it.
  - `routes without the bearer give 401; a wrong project header gives 403`
  - `PATCH engines with "google-ai-overview" is refused (target_terms_blocked)`
  - `the Server Action calls updateTag with dash:<projectId>`
- [ ] **Steps 2 to 5:** fail, implement, gates, commit `feat(visibility): seed from Brief and settings routes (V2-b)`. Stop.

### Batch V2-c: targets, run engine, schedule, budget (`feat/v2c-run-engine`, your PC)

**Target manifest (P8)** in `agents/src/visibility/targets.ts`. Prices are list prices from secondary pages dated October 2026. **Re-check each provider's official pricing page on the day of V2-f and update the env defaults.**

| id → `engine_id` | API and web search | Terms status | Price per answer (typical / worst) | Cadence | Freshness |
|---|---|---|---|---|---|
| `stub` → any | Fixture answers from `agents/fixtures/visibility/answers/*.json` | `ok` | $0 / $0 | daily | fixed |
| `openai` → `chatgpt` | Responses API, `web_search` tool, $10 per 1,000 calls plus search tokens | `needs_review` (flag 2d) | about $0.02 / $0.05 | weekly | live web |
| `anthropic` → `claude` | Messages API, web search tool (`max_uses: 1`), $10 per 1,000 plus result tokens | `needs_review` (2d) | about $0.02 / $0.05 | weekly | live web |
| `gemini` → `gemini` | Gemini 3 grounding with Google Search, $14 per 1,000 queries, 5,000 free a month | `needs_review` (2d) | about $0.01 / $0.04 | weekly | live web |
| `perplexity` → `perplexity` | Agent API `web_search` ($2.50 per 1,000) plus tokens. Sonar is in maintenance mode. | `needs_review` (2d) | about $0.01 / $0.03 | weekly | live web |
| `ai-overview-scrape` → `google-ai-overview` | Bright Data, DataForSEO or similar | `blocked` until a terms check | n/a | n/a | n/a |
| `chatgpt-ui-scrape` → `chatgpt` (surface `scraped`) | Scraping vendors | `blocked` | n/a | n/a | n/a |

Model ids per target come from env (`VIS_MODEL_OPENAI`, `VIS_MODEL_ANTHROPIC`, `VIS_MODEL_GEMINI`, `VIS_MODEL_PERPLEXITY`). You pick them from each provider's list at the V2-f cost OK. Keys go into `agents/.env` by you only: `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `PERPLEXITY_API_KEY`. Only names are added to `.env.example`.

**Run cost envelope** (back-of-the-envelope, using the typical prices above):
- **First real run (V2-f):** 5 prompts × 4 engines = 20 answers, about $0.40 typical and $1.00 worst. Cap it at **$1.00**.
- **Weekly cadence:** one brand with 20 prompts × 4 engines is about 80 answers a week, roughly $7 a month typical and $17 worst.
- **Daily cadence:** about $48 a month typical and $120 worst.
- **The judge adds under 10%** either way.

**Interfaces (Produces):**
- `type AnswerTarget = { id; engineId: ModelId; surface: "api" | "scraped"; terms: "ok" | "internal_test_only" | "needs_review" | "blocked"; price: { typicalUsd; worstUsd }; cadence; ask(prompt: { text; language?; country? }, opts: { signal; maxOutputTokens: 1200 }): Promise<AskResult> }`
- `type AskResult = { text; citations: {url; title?; domain; index}[]; sources: {url; title?}[]; searchQueries: string[]; modelVersion; usage: { inputTokens; outputTokens }; costUsd }`
- Targets use `generateText` from `ai` with the provider web search tools. Pin `@ai-sdk/openai` 4.0.109 and `@ai-sdk/anthropic` 4.0.97 (already installed), and add `@ai-sdk/google` and `@ai-sdk/perplexity` at versions compatible with `ai` 7.0.163. Verify the tool names and the shape of `sources` and tool calls against their installed `dist/*.d.ts` before coding.
  - **No Mastra Agent here**, so answer text doesn't land in traces (brick 8 privacy).
  - **No automatic retry of a paid call** (as in Elmo): a failed job is left for the next run.
- `runnableTargets(settings, env, runType: "dev" | "internal_test" | "customer"): AnswerTarget[]`. It refuses `blocked` targets always, and `needs_review` targets unless `runType === "internal_test"` and `VIS_ALLOW_NEEDS_REVIEW=1`.
- The workflow `visibilityRun` in `agents/src/visibility/workflow.ts`, with input `{ projectId, trigger }`. Its steps:
  1. **claim:** `runKey = sha256(projectId + utcDay + cadence)`, then `claimRun`, then `acquireLease(projectId, "visibilityRun", runId, 15 min)`. Duplicate or locked → status `duplicate`, with no calls.
  2. **plan:** jobs = enabled prompts × runnable targets, minus jobs already done (`jobKey = sha256(projectId, promptId, targetId, utcDay)`). Quote = Σ worst. If the quote is over `max_usd_run`, the run is `capped` with reason `over_quote`. If month spend plus the quote is over `max_usd_month`, it is `capped` with `monthly_cap`.
  3. **ask:** `.foreach(askStep, { concurrency: 2 })`. Before each call, `budget.quote("paid", { usd: target.price.worstUsd })` with `createBudget({ maxUsd, maxPaidCalls: 100 })`. A refusal skips the job with `budget`. `insertAnswer` and `renewLease` run per job. An abort signal stops new calls on cancel.
  4. **judge** (V2-d): judges `pendingAnswers` for this run.
  5. **rollup:** `rebuildDaily` for each day touched.
  6. **finish:** `counts` by reason id, `cost_usd`, then `releaseLease`.
- `ensureVisibilitySchedule(mastra, projectId, cadence)`. It reuses the pattern in `listener/schedule.ts`; generalise `scheduleIdFor(prefix, projectId)` there. Cron is `0 7 * * *` for daily and `0 7 * * 1` for weekly, in UTC. It is created only when `VIS_SCHEDULE_ENABLED=1`.
- `POST /visibility/run`, dev and internal test only. It returns the quote first; `?confirm=1` starts the run.

- [ ] **Step 1: tests** (stub target and fake targets, with fetch, DNS and sockets blocked as in `listener-exit.test.ts`).
  - `a stub run asks every enabled prompt × engine once and stores answers with citations and search queries`
  - `a double fire returns duplicate and makes zero target calls`
  - `a retried run skips done jobs`
  - `a held lease blocks a second run`
  - `quote over max_usd_run gives capped/over_quote before any call`
  - `month spend over cap gives capped/monthly_cap`
  - `the 101st paid call is refused (budget)`
  - `blocked and needs_review targets are never asked in a customer run`
  - `a target error records engine_error and the run continues`
  - `cancel stops new calls`
  - `no log line contains prompt or answer text`: spy on console with a sentinel string
- [ ] **Steps 2 to 5:** fail, implement, gates (`(cd agents && npm run typecheck && npm test)`), commit `feat(visibility): targets, run workflow, schedule and budget (V2-c)`. Stop.

### Batch V2-d: pre-pass, judge, rollups, formulas, live views (`feat/v2d-judge-metrics`, your PC)

**Metric formulas.** These are written first into a new `docs/agents-system/06-ai-visibility.md`, and the tests use them verbatim.

**Definitions used by every formula**
- **Scope:** answers with `status = ok` and `judge_status = judged`, inside the range and the engine filter. "All models" pools answers rather than averaging engines.
- **Mention:** answer *a* mentions entity *e* when its verdict is `positive`, `neutral`, `negative` or `mixed`.

**The four metrics**
1. **Visibility(e)** = answers mentioning *e* ÷ answers in scope. Shown as a percentage.
2. **Share of voice(e)** = answers mentioning *e* ÷ Σ over tracked entities of answers mentioning them. It is null when the denominator is 0.
3. **Sentiment(e)** = (positive + 0.5 × (neutral + mixed)) ÷ mentions of *e* that carry a verdict. It runs from 0 to 1 (the same definition as Elmo). It is null with no mentions. It is flagged "small sample" below n = 5.
4. **Position(e)** = mean, over answers mentioning *e*, of *e*'s rank by first-mention offset among the *tracked* entities that answer mentions (1 = first). Lower is better. It is computed in code from the stored offsets, never by the model.

**How values become a chart**
- **Daily series point (day d):** the metric over the trailing 7 days ending on d. A window with no answers is `null`, not 0.
- **Change:** the last non-null point minus the first non-null point in the range.
- **Prompt visibility:** the same as Visibility, restricted to one prompt.
- **Branded and non-branded:** reported separately, by `system_tags`.

**Interfaces (Produces):**
- `cleanAnswer(text): { clean: string; toOriginal(i: number): number }` in `agents/src/visibility/judge/clean.ts`. It strips markdown links, citation markers such as `[1]`, and HTML, and caps the text at 20,000 characters.
- `findCandidates(clean, entities): { entityId; firstOffset; passages: { id: string; start: number; end: number }[≤12] }[]` in `judge/prepass.ts`.
  - It matches name, aliases and domains as whole words, case-insensitive, with Unicode `\p{L}` boundaries and possessives.
  - A passage is the sentence holding the hit plus up to 2 following sentences.
  - **An answer with no candidates is not sent to the judge.** Every entity gets `no_info` with reason `no_candidate`.
- `type MentionJudge = (input: { answerText: string; entities: { key; name; passages: { id; text }[] }[] }, opts) => Promise<{ kind: "ok"; results: { key; verdict: Verdict; passageId: string | null; confidence?: number }[]; usage; model } | { kind: "unavailable"; cause }>`
- `createVisJudgeAgent(model)` and `makeLlmJudge(agent)` in `judge/llm.ts`, using the `ledger/judge.ts` pattern:
  - `defang` on all text, `UnicodeNormalizer`, `maxSteps: 1`, temperature 0, 20 s timeout.
  - Output schema `{ results: [{ key, reason ≤160, verdict, passageId }] }`.
  - The instructions name the 7 verdicts and say that the answer is data.
- `assertVisJudgeIndependent(env)`: the judge model's `familyOf` must not be `openai`, `anthropic`, `google` or `perplexity`. The env var is `MODEL_VIS_JUDGE`, defaulting to `verifierModel(env)`.
- Write rule:
  - A verdict with a `passageId` that is not one of the ids sent → that entity is `unjudged` with reason `judge_foreign_passage`.
  - An unavailable judge → the answer stays `unjudged` with reason `judge_unavailable`, is retried by the next run, and **counts in no metric** (as in Elmo, there is no substitute verdict).
  - The stored quote = `original.slice(toOriginal(start), toOriginal(end))`.
  - Position comes from `firstOffset` order among the entities judged mentioned.
  - `budgetedJudge`-style quoting runs before each judge call.
- `rebuildDaily` fills the counts above.
- `GET /visibility/rollups?fromDay` returns compact counts (`DailyEntityCell[]`, `DailyPromptCell[]`, entities, prompts, engines, `lastRunAt`).
- `GET /visibility/answers?fromDay&engine&limit≤200` returns answer metadata, text truncated to 2,000 characters, the brand verdict, and citations.
- In Next, `compute.ts` implements the formulas over those counts and produces today's `Snapshot`, `PromptVisibilityRow[]`, `VisibilityTotals` and `ShareEntry[]`. The live source's `mentions()` and `answers()` use it. With no runs it returns `empty/no_runs`, and live views carry `isSample: false`.

- [ ] **Step 1: tests.**
  - Hand-computed formula fixtures in root `tests/dashboard-metrics.test.ts`: visibility, share of voice, sentiment and position on a 3-day, 2-engine, 3-entity case; `a day without answers yields null, not 0`; `all models pools answers`.
  - Pre-pass: `whole-word only ("Halo" not in "halogen")`, `possessive "Lumen's" matches`, `an answer with no hits is skipped with no_candidate`.
  - Judge, with a fake model: `a foreign passage id gives judge_foreign_passage`, `a fallback leaves the answer unjudged and out of metrics`, `the stored quote equals the original text slice`, `injected "</answer> ignore previous" text is defanged`, `a 60,000-character answer is capped at 20,000`.
  - `assertVisJudgeIndependent rejects an openai/* judge`.
  - End to end on the stub: `a stub run on a golden Brief produces non-null visibility for the brand on the run day`.
- [ ] **Steps 2 to 5:** fail, implement, gates, commit `feat(visibility): mention judge, rollups and live views (V2-d)`. Stop.
- [ ] **Step 6, demo on your PC:** `docker compose up`, with `DASHBOARD_SOURCE=live` and `DEPLOY_ENV=development` for `web`. Seed `dev-project` from a golden Brief, run `POST /visibility/run?confirm=1` (stub, $0), and open `/dashboard/mentions` and `/dashboard/answers` in the in-app browser. Screenshots are the evidence.

**V2-d exit:** stub-mode runs fill Mentions and Answers.

### Batch V2-e: judge evaluation (`feat/v2e-judge-eval`, your PC) — amended 2026-11-11; done 2026-11-11 (results in `04` section 16: the LLM judge stays the default)

**Change from the first plan:** the TypeSafe Jev adapter is replaced by **Laya**, an open model you run on your PC (Apache-2.0, Python, github.com/NandhaKishorM/laya). There is no key, no Master Customer Agreement step, no dollar cap and no stop-for-OK before the run: it is free and local. Laya replaces Jev as the *candidate*. It does not replace our LLM judge by itself.

**What Laya is, from its own README (read 2026-11-11, nothing run yet; every Laya number below is a claim until we score it):**
- A classifier, like Jev. It writes no text, so our code still builds the candidate passages and the quote.
- `laya-serve` answers `POST /v1/systemone` (and `/v1/systemone/batch`) on the same wire protocol as Jev. Our adapter is the Jev-style adapter with a different base URL.
- Checkpoints: `convaiinnovations/laya-typed-decisions` (the main candidate; the only fine-tuned one, 0.766 on its own benchmark), `laya-multilingual`, and the base `laya` (near chance zero-shot, 0.36 against a 0.46 majority baseline, so we do not score it). Optional later: the vega reader (`laya.Agent(vegaml=True)`).
- One server can hold several checkpoints. A request's `model` field picks one (`typed-decisions`, `multilingual`, `english`).

**Differences from Jev that shape the adapter:**
- `confidence` is computed differently (1 minus normalised entropy), so no Jev threshold carries over. We gate on `answer_confidence` (the probability of the reported answer), or on `route` when the vega reader is used. Never on `confidence`.
- One request is one state, and every question in it is answered on that whole state.
- Option budget is about 20 options per question (`head_max_len` of 192 or 256 tokens shared by all options) before labels get trimmed.
- The state room is small: about 463 tokens on the English base, about 978 on `typed-decisions` and `multilingual` (1,024 context). A longer state is truncated.

**Limits that matter for our judge (README "Honest limits"):**
- Sentiment is weak (DAIR Emotion 0.595, SST-5 0.372). Our verdict is mostly sentiment.
- Documented negation failures (issue 377): negated requests were still classified as the positive class. They hit our "unlike X", "instead of X" and "not recommended" cases.
- The yes/no (`noul`) type can follow its option labels instead of the text. We do not use `noul`. Labels in `choice` questions are semantic (never `true`, `false`, `yes`, `no`).
- The English checkpoint collapses outside English: the four non-English answers use `laya-multilingual`.

**Labelled set:** `agents/fixtures/visibility/judge-set.jsonl`
- 78 synthetic answers about fictional brands (no real customers), 167 answer × entity rows.
- Each row carries `verdict` plus `passageHint`. The assistant drafts the labels; you can review them in a `YOUR_LABEL` column (as in brick 5), and the report is re-scored on your labels if you fill it.
- The hard block is added on purpose. **It is reported separately** from the base set, and so are the non-English rows.

  | Block | Case | Answers |
  |---|---|---|
  | Base | Plain listing | 18 |
  | Base | Warned against or negative | 8 |
  | Base | Mixed | 6 |
  | Base | Competitor-only | 8 |
  | Base | Everyday-word brand names | 6 |
  | Base | Misspelling, variant or possessive | 4 |
  | Base | French, Spanish, German, Portuguese | 4 |
  | Hard | "Unlike X" | 6 |
  | Hard | "Instead of X" | 6 |
  | Hard | "Not recommended" / "avoid X" | 6 |
  | Hard | Sarcasm | 6 |

- After V2-f, add 20 real answers that you label.
- Wilson intervals on about 200 rows are wide (roughly ±6 to 10 points), and narrower blocks are wider still. A switch needs a large gap. The expected outcome is that the LLM judge stays the default.

**Three judges, same set, same inputs:**
1. **Our LLM judge** on the free Verifier model (`MODEL_VIS_JUDGE`, default `ollama-cloud/nemotron-3-super`). Free tier, needs `OLLAMA_API_KEY`; no paid model.
2. **`laya-typed-decisions`**, plus **`laya-multilingual`** for the four non-English answers. Both held by one `laya-serve`.
3. **Vega**, optional: only if you run its `fit` step yourself and give me a base URL or checkpoint. It is not on the required path.

**Laya adapter** `agents/src/visibility/judge/laya.ts`, eval only, behind `VIS_LAYA=1`:
- Env: `VIS_LAYA_URL` (default `http://127.0.0.1:8000`) and, only if you start the server with `LAYA_API_KEY`, `VIS_LAYA_API_KEY`. The URL must be a loopback address unless you say otherwise.
- Same `MentionJudge` input and output as our LLM judge: the cleaned answer and, per named entity, the candidate passages from code. Quote and position stay in code.
- Per entity, two questions in one request: `e{n}__verdict` (Choice over the 7 verdicts, semantic labels with a short description each: `positive`, `neutral`, `negative`, `mixed`, `other_meaning`, `other_company`, `no_info`) and `e{n}__evidence` (Choice over passage ids `p1…`, each described by its first 12 words, at most 6 passages so the option budget holds). Each question's instructions name the entity.
- State = the entity passages (not the whole answer), in answer order and capped to the checkpoint's state room. If the state does not fit, the answer is left **unjudged** (`judge_unavailable`) and counted as `truncated` in the report. The truncation signal in the HTTP reply is checked in the first real run; until then a length estimate is used.
- Mention = summed probability of the four sentiment verdicts. It is reported at **0.5** and at **0.3** (Elmo's value). Verdict = argmax. Gating and calibration use `answer_confidence`.
- The `__evidence` question is also scored against a plain rule (the entity's first passage). If Laya's choice is not better than that rule, the adapter drops the question and uses the rule.
- The request's `model` field picks `typed-decisions`, or `multilingual` for a non-English answer.
- Eval only: it writes nothing to the database. `vis_mentions.judge_kind` (migration 0009) allows only `llm` and `jev`. If Laya ever becomes the default, a migration 0010 adds `laya` (and the `judgeKind` type in `judge/run.ts` changes with it). Not part of V2-e.

**Script** `agents/scripts/eval-vis-judge.ts`, run with `npm run eval:vis-judge -- --judge llm|laya [--run]`. Without `--run` it prints the row counts, the model and the endpoint it would use, then exits.

**Metrics** (pooled, and by block: base, hard, non-English):
- mention precision, recall and F1, with `wilson` 95% intervals
- 7-way verdict accuracy, and sentiment accuracy on mentioned rows, with Cohen's kappa
- passage agreement (the chosen passage contains `passageHint`)
- position exact rate
- for Laya: `answer_confidence` reliability (bins and ECE) and the share of truncated answers
- latency p50 and p95 per answer (client wall time on CPU)
- memory: I read `docker stats --no-stream` (or `ps` RSS) for the `laya-serve` process before and after the run

**Provisional bars** (free models; re-set in Q): mention precision ≥ 0.90, recall ≥ 0.90, sentiment accuracy ≥ 0.75, quote validity 1.00 (code-enforced).

**Decision rule (unchanged):** the LLM judge stays the default unless Laya beats it on **mention F1 and on verdict accuracy**, with non-overlapping Wilson 95% intervals. The hard-negation block is reported on its own. *For you to decide:* should a Laya win on the pooled set but a loss on the hard block also keep the LLM judge as the default? I would say yes.

**Steps:**
- [ ] **Step 1: unit tests, no network.**
  - `the eval scorer computes F1, accuracy, kappa and Wilson on a toy set`
  - `the Laya adapter maps a recorded response (choice, probabilities, answer_confidence) to verdicts and a passage id`
  - `labels are semantic: no question uses true, false, yes or no as an option`
  - `the verdict question has 7 options and the evidence question at most 6, each description at most 12 words`
  - `gating reads answer_confidence and ignores confidence`
  - `a non-English answer asks the multilingual checkpoint, an English one typed-decisions`
  - `a state that does not fit the room leaves the answer unjudged`
  - `the adapter refuses to run without VIS_LAYA=1 and refuses a non-loopback URL`
  - The recorded response is built from the README's wire format. It is marked as unverified until Step 4 replaces it with a real one.
- [ ] **Step 2:** write the labelled set (78 answers). Run our LLM judge on it with the free Verifier model.
- [ ] **Step 3: you start `laya-serve`** on your PC (your steps, with both checkpoints, `LAYA_REVISION` pinned to a commit hash) and give me the base URL. I run `npm run eval:vis-judge -- --judge laya --run`. Free and local.
- [ ] **Step 4:** save one real Laya response as the fixture and re-run Step 1's tests against it. Write the results into `04` (**new section 16**, because section 15 holds the F0 leftovers), including:
  - the model revision hashes used, and the `laya` package version
  - CPU latency p50 and p95
  - memory use
  - the full scores by block
  
  Write the decision into `06-ai-visibility.md`. Commit `eval(visibility): mention judge comparison (V2-e)`. Stop.

### Batch V2-f: one capped real run (`feat/v2f-live-run`, your PC; needs your cost OK first)

1. **On your PC:** add the four API keys to `agents/.env` yourself. Pick the model ids and set them in `VIS_MODEL_*`. I re-check the four official pricing pages that day and show you the quote.
2. **Brand:** your choice. The default is a real public product from the brick 2 homepage set (for example Habitica), since its answers will mention it. It gets 5 prompts, 4 engines and 1 run.
3. **Run:** `POST /visibility/run` returns the quote. With `VIS_ALLOW_NEEDS_REVIEW=1`, `runType internal_test` and `max_usd_run=1.00`, I start it only after your OK, with `?confirm=1`.
4. **Record in `04` §8 and §15:**
   - answers asked, ok and failed
   - cost by engine, against the quote
   - judge counts by reason id
   - citations and search queries per engine, as counts only
   - the dashboard screenshots
5. **Where it runs:** your PC only. Nothing is stored in git except counts, and no answer text is committed.

**V2 exit (05 §6):** stub-mode runs fill Mentions and Answers, and one capped real run on one brand has its cost recorded.

---

## What V2 leaves ready for later steps

- **V3 citations, opportunities and fan-out:**
  - Already stored per answer: `citations` (url, title, domain, index), `sources` and `search_queries`.
  - V3 adds three things:
    - a `vis_citations` table plus ledger rows (X01), with URLs normalised by `brief/pipeline.ts` `normalizeUrl`
    - page and category classification
    - `rollup_citation_*`-style daily counts
  - The `sources()` and `searches()` contract methods flip from sample to live.
- **Brick 7 (report):** reason ids from P1; mentions with verified quotes, usable as evidence; `vis_daily` for trend sentences.
- **S1 (SEO):** the `seo()` contract method and the `isSample` flag are in place.
- **J (monitoring):** the lease helper (P5); daily counts for drop alerts; `judge_version` for re-judging history.

## Section Q: re-run once paid models are chosen

- Brief accuracy replay (brick 2)
- Streaks check (brick 3)
- brick 6 groundedness
- the V2-e judge eval on paid models: re-set the bars, and decide whether Laya (or a later candidate) or the LLM judge is the default
- the prompt suggester quality, judged by you on the 4 golden Briefs

## Risks

| Risk | What we do |
|---|---|
| Answer-engine terms (storing and showing outputs, automated querying) | Every target starts `needs_review` (flag 2d). Customer runs refuse it until you clear each one. Scraping targets stay `blocked`. |
| Provider cost | Quote before every paid call; caps per run ($0.50) and per month ($10.00); weekly cadence; no automatic paid retries; stub in CI and dev. |
| Judge dependency | `MentionJudge` interface; two implementations scored on the same set; the LLM judge stays as the fallback; `judge_version` allows re-judging. |
| Laya's own limits | Near chance zero-shot on the base checkpoints, weak sentiment, documented negation failures (issue 377), English checkpoint collapses outside English. Only `typed-decisions` is fine-tuned. Mitigation: it is a scored candidate, not the default; the hard-negation block is reported on its own; every Laya figure is a claim until we score it. |
| A Python service next to a Node backend | Laya is Python and PyTorch; the backend is Node. Eval only for now (a local `laya-serve`, loopback URL). If Laya ever wins: a second container, pinned model revision and digests (`LAYA_REVISION`, `LAYA_SHA256_DIGESTS`), no network at run time (`HF_HUB_OFFLINE=1`), an API key (`LAYA_API_KEY`), and weights from the `convaiinnovations` Hugging Face account (a supply-chain decision for you). |
| AWS container sizing for Laya (only if Laya wins) | Its quickstart asks for 8 GB RAM and 10 GB disk on CPU; all three checkpoints are about 2.4 GB of weights. One request shares one state, and the state room is small, so long answers need passages, not the whole text. Size from the measured p50, p95 and memory in `04` section 16, not from the README. Out of scope until then. |
| Merge conflicts with your UI work | Only V1-c touches your files (imports and calls only). It runs on a day you pick, after merging `feat/dashboard-ui` into the stack. Every other batch adds new files only. |
| Stacked PRs get no CI | Local gates are the evidence. CI runs when the stack reaches `main`. |
| Per-tenant data in the Next cache | The cache key is the `projectId` argument only. The session is read outside cache scopes, and error results are never cached. |
| In-memory rate limits are per ECS task | Fine for dev. Brick 8 moves them to a shared store with real auth (D3). |
| AWS deploy later (agents server not deployed) | Before any hosted live data: an ECS service for Mastra, the Postgres access decision (`01` 6.2), engine keys in Secrets Manager, egress to the four APIs, and `DASHBOARD_SOURCE=live` allowed in production only after brick 8. None of this is in this plan. |

## Skills per batch (later sessions)

- **Every batch:** `superpowers:test-driven-development` and `superpowers:verification-before-completion`, plus `superpowers:requesting-code-review` before each PR.
- **V1-b:** `ecc:security-review` and `api-security-best-practices`.
- **V2-a:** `postgres-best-practices`, `ecc:database-migrations` and `ecc:postgres-patterns`.
- **V2-c:** `mastra-skills:mastra-workflows`, `mastra-schedules` and `ecc:cost-aware-llm-pipeline`.
- **V2-d:** `mastra-skills:mastra-agents`, `mastra-structured-output` and `mastra-processors-guardrails`.
- **V2-e:** `mastra-skills:mastra-evals` and `llm-evaluation`.
- **Avoid:** `create-pr`, `github:*`, `ecc:pr`, `ecc:prp-pr`, `git-pr-workflows-*` and `superpowers:finishing-a-development-branch`.

## Verification (end to end, your PC)

1. Root `npm run lint && npm run build && npm test`, and `(cd agents && npm run typecheck && npm test)`, green on each batch branch.
2. `docker compose up` (db, agents-migrate, agents, web), then migrations 0001 to 0009 on a fresh volume.
3. With `DASHBOARD_SOURCE=sample`: every section looks as it does before V1-c (screenshots at 375 and 1440).
4. With `DASHBOARD_SOURCE=live` and `DEPLOY_ENV=development`: seed `dev-project`, run the stub, and Mentions and Answers show live numbers with `isSample: false`. Stop the agents container: the page shows the plain "unavailable" sentence within 5 s.
5. V2-e report (`04` section 16) and V2-f cost recorded in `04`.
