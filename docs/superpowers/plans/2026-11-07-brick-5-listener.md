# Brick 5 (batches 5a and 5b): Listener, replay source only — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (native, recommended) or superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax. After approval this file is copied to `docs/superpowers/plans/2026-11-07-brick-5-listener.md` (first commit).

**Goal:** A Listener workflow (D04) that builds queries from a Brief (D03), reads posts through a source adapter (P13, `replay` only), drops stale posts before any fetch (S16), dedups (S15), classifies with one cached cheap-tier call (S01), writes posts, signals and evidence to the existing ledger, records each run with a cost quote, and runs on an idempotent Mastra schedule (P15).

**Architecture:** Services first (plain TypeScript in `agents/src/listener/`, all injectable: clock, adapter, store, classifier, embedder), then one Mastra workflow `listenerRun` whose steps pass ids only (traces store step input and output, so no post text in step I/O). Postgres tables in migration 0005; memory twins for tests. The exit test runs the whole workflow on committed synthetic fixtures with the network blocked.

**Tech stack:** `@mastra/core` 1.82.0 (workflows, `mastra.schedules`, Agent with `structuredOutput`), zod 4, pg, vitest 5. No new dependencies.

**Spec:** `docs/agents-system/04-build-order.md` (3 brick 5, 3.1, 3.2, 5), `02-agent-design.md` (3, 5.4, 6, 8, 11), `01-architecture.md` (2, 6.4, 6.5), `session-rules.md`, the founder's launch message for this brick.

## Context

Bricks 2 (Brief) and 4 (Ledger, Verifier) are built. The Listener is the first brick that turns a Brief into evidence. Linkup and live sources are not allowed yet (terms flag 2a, rule R5), so 04 section 3.1 says prove the machinery on rung 1: a `replay` adapter over the saved runs in `research/g1-runs/`. This plan covers batches 5a (offline services) and 5b (classifier, ledger writes, cost quote, schedule).

## Step 0 (after approval, before any code)

```bash
git switch -c feat/brick-5-listener feat/brick-4-ledger
```
No push, no PR, no merge to main without your OK.

## Facts found while reading (they change the exit check, please confirm)

1. **The labelled sample is not in g1-runs.** `g1-pilot-labels.csv` lives at `/home/yassinegprd/wisentry/docs/agents/g1-pilot-labels.csv`: 64 Reddit threads (finance 8, language 18, skincare 18, pet 20), columns `id, niche, thread_title, url, my_label_P1_P2_No, note, YOUR_LABEL`. Labels: P1 39, P2 6, No 19. `YOUR_LABEL` is empty in all 64 rows. The 7 `label_sheet.csv` files inside g1-runs (616 rows) have both label columns empty.
2. **None of the 64 labelled threads is in the saved runs** (matched by Reddit id: 0 of 64 in the 40 saved pages, 0 of 64 in the 634 saved search results). So the only text for the labelled sample is `thread_title`. **Plan: measure S01 on title-only input, n = 64**, and say so in the report. The `note` column is not given to the model (it is the labeller's comment).
3. **Dates:** 43 of 54 saved pages carry "N days ago"-style text; only 44 of 1,081 saved search snippets carry any date. So the pre-fetch gate depends on the Reddit-id estimate, and the page text confirms after fetch. `pipeline-*/leads.csv` gives 36 (Reddit id, age in days on 2026-11-03) pairs, which are the calibration anchors.
4. **Anchor table decision (default below, reject at approval if you disagree):** commit a table of about 12 `(base36 id, ISO date)` pairs derived from those 36 rows: numbers only, no title, no subreddit, no URL, no text. Without committed anchors the estimator cannot run in CI. Alternative: anchors loaded at run time from g1-runs only (then CI tests use synthetic anchors and the production estimator has none).
5. Mastra 1.82: workflow schedules (`createWorkflow({ schedule })` and `mastra.schedules.create({ workflowId, ... })`) are not marked beta; the split-worker deployment is beta and is not used (no `MASTRA_WORKERS`). Delivery is best-effort: fires can be skipped, and retries can publish duplicates "with the same run ID". An in-memory schedules store exists for tests.

## Global constraints

- Throwaway ids only: tests `test-listener-<random>`, evals `eval-listener-<scenario>`. Delete only rows created under your own throwaway id; never touch other rows.
- Migration `agents/migrations/0005_listener.sql`, applied only by `agents/scripts/migrate.ts` (`npm run db:migrate`), never `drizzle-kit migrate`.
- Logs: ids, counts and rule names only. Never emails, idea text, Brief values, queries, URLs or post bodies. Failure logs go through `logFailure` (`src/brief/log.ts`).
- Stored Reddit text is internal: nothing from g1-runs or the label CSV is committed, printed in reports or put in fixtures. Committed fixtures are small and synthetic. Tests that need g1-runs use `describe.skipIf(!g1Available)` with the message `research/g1-runs not found (set LISTENER_REPLAY_DIR); replay-on-real-data tests skipped`.
- g1-runs is read only (the adapter opens files read-only, never writes beside them).
- Files under 500 lines. Commit explicit paths only, never `git add -A`. Commit messages end with the Co-Authored-By line.
- No Linkup, Hacker News or any live source, no Reddit/X scraping, no Scrapling, no rung 4.
- Accuracy is not a goal (memory: accuracy deferred until paid models): report precision and recall with n and Wilson 95% intervals, do not tune the prompt or model.
- Classifier: cheap tier (`modelFor("cheap")`), no tools, `maxSteps: 1`, `structuredOutput` with `jsonPromptInjection: true` and `errorStrategy: "fallback"`.
- Author: never stored; `u/name` and `@name` mentions in text become `u/[user]` / `@[user]`.

## Review focus (failure modes no spec line tests; each has a test in its owning task)

1. A schedule fires twice in the same hour while the first run is still going: the second must not call the adapter or the classifier (Task 9, `concurrent duplicate fire is a no-op`).
2. A fire is skipped: the next run's window starts at the last finished run's window end, so no posts fall in a gap (Task 9, `skipped fire widens the next window`).
3. Post text that closes the delimiter (`</post>`, full-width `＜/post＞`) or carries an instruction: the scan stops it before the model, and nothing it says becomes evidence (Task 7).
4. A quote returned by the classifier that is not a real span of the stored post text: no evidence row, counted as `quote_not_in_post` (Task 8).
5. A crash halfway through a run: a re-run in the same hour resumes without double-counting new posts, classifier calls or cost (Task 9, `resumed run counts each post once`).

---

### Task 1: Post contract, normalisation and the migration

**Files:**
- Create: `agents/src/listener/post.ts`, `agents/src/listener/normalise.ts`, `agents/migrations/0005_listener.sql`
- Test: `agents/tests/listener-post.test.ts`

**Interfaces (produces):**
- `PostKind = z.enum(["pain","hiring","funding","mention"])`; `AgeBasis = z.enum(["source","page_text","id_estimate","unknown"])`
- `PostSchema` (zod) = `{ id: /^pst_[a-z0-9]{20}$/, projectId, source: string, externalId: string (max 200), url, urlHash, textHash, nearHash: string (16 hex), kind, community?: string, engagement?: { comments?: int; score?: int }, title: string (max 300), language: string (2 to 20, "und" allowed), region?: string, threadType: "thread"|"comment", postedAt?: iso, ageBasis, firstSeenAt: iso, ledgerSourceId?: /^src_/ }`. No author field. `newPostId()`.
- `SignalSchema` = `{ projectId, postId, label: "request"|"complaint"|"switching"|"question"|"other", intentStrength: "high"|"medium"|"low"|"none", fit: boolean, reason: string (max 200), model, cacheKey, evidenceId?: /^ev_/ }` (02 section 3 Signal).
- `canonicalUrl(url: string): string` (lowercase host, `old.`/`np.`/`m.` to `www.` for reddit, drop query, fragment and trailing slash), `externalIdOf(source, url): string` (Reddit: base36 id after `/comments/`; else `urlHash`).
- `normalisePostText(raw: string, cap = 8000): string`: NFKC, strip control and zero-width chars, collapse whitespace, mask `u/name` and `@name`, cap length.
- `detectLanguage(text): "en"|"fr"|"de"|"es"|"und"` (stopword counts, `und` below 3 hits).

Migration 0005 (all `IF NOT EXISTS`, schema `app`, every table keyed by `project_id`, composite FKs like 0003):
- `listener_runs (id text PK '^run_[a-z0-9]{20}$', project_id, run_key text, window_from, window_to, status in ('running','done','cancelled','failed'), stop_reason text null, lease_until timestamptz, started_at, finished_at, counts jsonb, calls int, input_tokens int, output_tokens int, cost_usd numeric(12,6) null, quote jsonb, log jsonb, UNIQUE(project_id, run_key), UNIQUE(project_id, id))` + index `(project_id, started_at)`.
- `listener_jobs (project_id, run_id, job_key, query_hash, source, page int, status in ('done','failed','blocked','skipped'), new_rows int, fetched int, PRIMARY KEY(project_id, job_key), FK(project_id, run_id))`.
- `listener_posts (id PK, project_id, source, external_id, url, url_hash, text_hash, near_hash, kind, community, engagement jsonb, title, language, region, thread_type, posted_at, age_basis, first_seen_at, ledger_source_id, UNIQUE(project_id, source, external_id), UNIQUE(project_id, id), FK(project_id, ledger_source_id) → ledger_sources)` + indexes `(project_id, url_hash)`, `(project_id, near_hash)`. Post text lives only in `ledger_sources.text`.
- `listener_signals (project_id, post_id, label, intent_strength, fit, reason text check length ≤ 200, model, cache_key, evidence_id null, created_at, PRIMARY KEY(project_id, post_id), FKs to posts and evidence)`.
- `classifier_cache (project_id, cache_key, model, output jsonb, created_at, PRIMARY KEY(project_id, cache_key))`.
Note in the plan of record: the spec's `UNIQUE(source, external_id)` becomes `UNIQUE(project_id, source, external_id)` because posts are project-scoped (one thread can matter to two projects).

- [ ] **Step 1: Write failing tests** `post schema rejects an author field`, `canonicalUrl folds old/np/m reddit hosts and drops query and fragment`, `externalIdOf returns the base36 reddit id`, `normalisePostText masks u/ and @ handles and strips zero-width chars`, `normalisePostText applies NFKC so full-width tags become ASCII`, `detectLanguage tags fr/de/es/en and returns und for short text`, `migration 0005 is idempotent and keys every table by project` (reads the SQL: every `CREATE TABLE` has `project_id`, every `CREATE` uses `IF NOT EXISTS`).
- [ ] **Step 2:** `cd agents && npx vitest run tests/listener-post.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement `post.ts`, `normalise.ts`, write `0005_listener.sql`.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `agents/src/listener/post.ts agents/src/listener/normalise.ts agents/migrations/0005_listener.sql agents/tests/listener-post.test.ts` — `feat(listener): Post contract, text normalisation, migration 0005`.

### Task 2: Source adapter interface (P13) and the replay adapter

**Files:**
- Create: `agents/src/listener/sources/types.ts`, `agents/src/listener/sources/replay.ts`
- Create fixtures (synthetic, invented text): `agents/fixtures/listener/search/*.json` (same shape as g1-runs: `{ q, data: { results: [{ name, url, content, type }] } }`), `agents/fixtures/listener/pages/*.json` (`{ url, data: { markdown, data: { title } } }`), about 12 posts over 2 niches, including: a stale one, a fresh one, a cross-post near-duplicate, a self-promotion post, a viral one (high comment count), an injection post, a page that 403s, one missing page.
- Test: `agents/tests/listener-replay.test.ts`

**Interfaces (produces):**
- `SearchQuery = { text: string; community?: string; intent: "pain"|"mention"; hash: string }`
- `SearchHit = { url: string; title: string; snippet: string; community?: string; postedAt?: string; engagement?: {...} }`
- `FetchedPage = { url: string; title: string; text: string; fetchedAt: string; postedAt?: string; engagement?: {...} }`
- `class SourceError extends Error { kind: "auth"|"payment"|"blocked"|"not_found"|"transient"; status?: number }` (`auth` = 401, `payment` = 402, `blocked` = 403/429/robots).
- `interface SourceAdapter { id: string; paid: boolean; pageSize: number; search(q: SearchQuery, page: number, opts: { signal?: AbortSignal }): Promise<{ hits: SearchHit[]; hasMore: boolean }>; fetch(url: string, opts: { signal?: AbortSignal }): Promise<FetchedPage> }`
- `replayAdapter(opts: { dir: string; fetchedAt?: string; faults?: Record<string, SourceError> }): SourceAdapter` — loads every `*/raw/*.json` (and the fixture layout) once, read-only; `search` returns pooled hits whose title+snippet contain every query word (case-folded, NFKC), filtered by `community` when set, sorted by URL, paged by `pageSize` 10; `fetch` looks a page up by `externalIdOf`; unknown → `SourceError("not_found")`; `faults` lets tests inject 401/402/403/transient per URL or query hash. `paid: false`. `g1RunsDir(env)`: `LISTENER_REPLAY_DIR` or `../../research/g1-runs` relative to the repo, `undefined` when absent.

- [ ] **Step 1: Write failing tests** `replay search matches all query words and pages by 10`, `replay search filters by community`, `replay fetch returns the stored page by reddit id`, `replay fetch of an unknown url is not_found`, `injected faults surface as typed SourceErrors`, `replay never writes into its directory` (snapshot of mtimes before/after), and `describe.skipIf(!g1)`: `loads g1-runs: counts only (search files, results, pages)` — asserts counts > 0, prints nothing else.
- [ ] **Step 2:** `npx vitest run tests/listener-replay.test.ts` → FAIL.
- [ ] **Step 3:** Implement `types.ts`, `replay.ts`, write the fixtures.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** Commit the two source files, `agents/fixtures/listener/search agents/fixtures/listener/pages`, the test — `feat(listener): source adapter interface and replay adapter`.

### Task 3: Query builder (D03)

**Files:** Create `agents/src/listener/query.ts`; Test `agents/tests/listener-query.test.ts`

**Interfaces:** `buildQueries(brief: Brief, opts?: { perSource?: number /* default 8, clamp 5..10 */ }): { queries: SearchQuery[]; negatives: string[] }`; `SELF_PROMO_NEGATIVES = ["we help","dm me","check out my","i built","i made","our app","my app","launching","promo code"]`.

Rules (04 3.2): use only fields with status `observed`, `inferred` or `confirmed`; buyer wording, never the brand (`product` value) or a competitor name inside a query; each query 2 to 4 words; templates per keyword: `{kw}` (mention), `best {kw} app`, `anyone tried {kw}`, `how do I {kw}` (pain; first-person questions); keywords longer than the template allows are trimmed to their first words; `targetCommunities` (`r/name`) become `community` on the query, not query text; dedupe case-insensitively; stable order; `hash = sha256(community + "\0" + text)`; negatives = Brief `negativeKeywords` + `SELF_PROMO_NEGATIVES`, lowercased. An empty Brief → no queries (the run records `no_queries`).

- [ ] **Step 1: Write failing tests** `every query has 2 to 4 words`, `queries never contain the product or a competitor name`, `first-person question templates are marked pain`, `communities scope queries instead of appearing in the text`, `missing fields are ignored and an empty Brief gives no queries`, `perSource is clamped to 5..10`, `negatives always include the self-promotion list`, `hash is stable across calls`.
- [ ] **Step 2–4:** run `npx vitest run tests/listener-query.test.ts` FAIL → implement → PASS.
- [ ] **Step 5:** Commit — `feat(listener): query builder from the Brief (D03)`.

### Task 4: Freshness gate (S16)

**Files:** Create `agents/src/listener/freshness.ts`, `agents/src/listener/reddit-anchors.ts` (the anchor table, numbers only, header comment saying where they came from); Test `agents/tests/listener-freshness.test.ts`

**Interfaces:** `type Clock = () => Date`; `ageFromPageText(text: string, fetchedAt: Date): Date | undefined` (reads `N minutes|hours|days|months|years ago`, `Nh/Nd/Nmo/Ny ago`, `Mon D, YYYY`, `YYYY-MM-DD`; relative to `fetchedAt`, not now; first match in the first 2,000 characters); `estimateRedditDate(id36: string, anchors = REDDIT_ANCHORS): Date | undefined` (piecewise-linear interpolation on `parseInt(id, 36)`; outside the anchor range → `undefined`); `postedAt(hit | page, fetchedAt?): { at?: Date; basis: AgeBasis }` (priority: source date, page text, id estimate, unknown); `gate(at: Date | undefined, now: Date, maxAgeDays = 14): "fresh"|"stale"|"unknown"`. Unknown age is kept and tagged `unknown` (counted as `age_unknown`), never dropped silently.

- [ ] **Step 1: Write failing tests** `reads "3 days ago" relative to fetchedAt`, `reads "2y ago" and "Mar 4, 2025"`, `ignores dates after the first 2000 characters`, `estimate is monotonic and exact on an anchor`, `estimate outside the anchor range is undefined`, `postedAt prefers source date, then page text, then id estimate`, `gate uses the injected clock (2026-11-04) and a 14-day default`, `a 2016 thread id is stale before any fetch`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit — `feat(listener): freshness gate with page-text and reddit-id ages (S16)`.

### Task 5: Dedup and viral filter (S15)

**Files:** Create `agents/src/listener/dedup.ts`; Test `agents/tests/listener-dedup.test.ts`

**Interfaces:** `simhash64(text: string): string` (16 hex chars, 3-word shingles over lowercased words); `hamming(a, b): number`; `NEAR_DUP_BITS = 3`; `isViral(p: { engagement?; communitiesSeen: number }, t = { comments: 500, score: 5000, communities: 3 }): boolean` (thresholds are guesses, named as such); `matchesNegative(text, negatives): string | undefined` (returns the matched rule name `negative_keyword` or `self_promotion`, never the phrase). Layer order in the run: (1) `UNIQUE(project, source, external_id)` insert-or-ignore (Task 6), (2) same `url_hash`, (3) `near_hash` within `NEAR_DUP_BITS` of a post already stored in the project, (4) viral → stored, not classified, rule `viral`.

- [ ] **Step 1: Write failing tests** `simhash of a reworded cross-post is within 3 bits`, `simhash of unrelated posts is far apart`, `viral by comments, by score and by cross-community spread`, `matchesNegative reports the rule name only`, `self-promotion phrases match case-insensitively`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit — `feat(listener): near-duplicate hash and viral filter (S15)`.

### Task 6: Listener store (memory and Postgres)

**Files:** Create `agents/src/listener/store.ts` (interface + memory), `agents/src/listener/store-pg.ts`; Test `agents/tests/listener-store.test.ts` (one contract suite run against both; Postgres part `describe.skipIf(!pool)` as in `ledger-store.test.ts`, project ids `test-listener-<random>`, cleanup deletes only those ids)

**Interfaces:**
```ts
interface ListenerStore {
  claimRun(r: { projectId; runKey; windowFrom; windowTo; now: Date; leaseMs: number }):
    Promise<{ kind: "new" | "resumed"; runId: string } | { kind: "duplicate"; runId: string; status: RunStatus }>;
  lastFinishedWindowEnd(projectId: string): Promise<Date | undefined>;
  jobDone(projectId: string, jobKey: string): Promise<boolean>;
  recordJob(j: JobRecord): Promise<void>;              // insert-or-ignore on (project, job_key)
  insertPosts(posts: Post[]): Promise<{ inserted: Post[]; ignored: number }>; // ON CONFLICT (project, source, external_id) DO NOTHING RETURNING
  findNear(projectId: string, urlHash: string, nearHash: string): Promise<boolean>;
  saveSignal(s: Signal): Promise<void>;                // upsert on (project, post_id)
  getCached(projectId: string, cacheKey: string): Promise<ClassifierOutput | undefined>;
  putCached(projectId: string, cacheKey: string, model: string, out: ClassifierOutput): Promise<void>;
  finishRun(runId: string, projectId: string, f: RunFinish): Promise<void>;
  getRun(projectId: string, runId: string): Promise<RunRecord | undefined>;
  costPerDay(projectId: string, from: Date, to: Date): Promise<{ day: string; runs: number; calls: number; inputTokens: number; outputTokens: number; costUsd: number | null }[]>;
}
```
`claimRun`: `INSERT ... ON CONFLICT (project_id, run_key) DO NOTHING`; on conflict, an existing `running` row whose `lease_until < now` is taken over (`resumed`, lease renewed in the same `UPDATE ... WHERE lease_until < $now`), anything else is `duplicate`. `findNear` in Postgres compares `near_hash` with `bit_count(('x'||a)::bit(64) # ('x'||b)::bit(64)) <= 3` over the project's posts (fine at this scale; noted as a scale limit). Rows read back are zod-validated.

- [ ] **Step 1: Write failing tests** (both stores) `claimRun returns new, then duplicate for the same key`, `an expired running lease is resumed, a live one is duplicate`, `insertPosts returns only new rows and the ignored count`, `findNear matches the same url hash or a near hash`, `classifier cache is per project`, `costPerDay groups finished runs by UTC day`, `a run of another project is invisible`, `rows from Postgres are validated`.
- [ ] **Step 2:** `npx vitest run tests/listener-store.test.ts` → FAIL; with `DATABASE_URL` set and `npm run db:migrate` applied, the Postgres suite also runs.
- [ ] **Step 3–4:** implement → PASS (both suites locally against the Compose database).
- [ ] **Step 5:** Commit — `feat(listener): run, job, post, signal and cache store (memory and Postgres)`.

### Task 7 (5b): Classifier (S01)

**Files:** Create `agents/src/listener/classifier.ts`; Test `agents/tests/listener-classifier.test.ts` (mock model from `tests/helpers/mock-model.ts`)

**Interfaces:**
- `ClassifierOutputSchema = z.object({ reason: z.string().max(200), label: z.enum(["request","complaint","switching","question","other"]), intentStrength: z.enum(["high","medium","low","none"]), fit: z.boolean(), quote: z.string().max(300) })` (reason first, as the judge does).
- `toBuyerStage(o): "P1"|"P2"|"No"` = request or switching with intent high/medium → P1; complaint or question, or request with low intent → P2; else No (used only by the eval).
- `buildClassifierPrompt(post: { title; text }, fit: { problem?; audience?; keywords: string[] }): string` — fit context inside `<brief>`, post inside `<post>`; both NFKC-normalised first, then `<`/`</` + `post|brief` defanged (pattern of `defang` in `src/ledger/judge.ts`); text capped at 4,000 characters.
- `createClassifierAgent(model)`: id `listener-classifier`, no tools, `UnicodeNormalizer` input processor, `maxSteps: 1`, `temperature: 0`, `maxOutputTokens: 600`, timeout 20 s. No model-based injection detector: same layers as the Verifier (scan, delimit, no tools, enum schema, quote must be a real span); a hit never reaches the model.
- `PROMPT_VERSION = "s01-v1"`; `cacheKey(textHash, fitHash, model) = sha256(textHash + fitHash + model + PROMPT_VERSION)`.
- `makeClassify(agent, modelId): (post, fit, opts?: { signal }) => Promise<{ kind: "ok"; out: ClassifierOutput; usage } | { kind: "blocked"; rules: string[] } | { kind: "fallback" | "error"; usage? }>` — `scanForInjection` on title + text before the call (hit → `blocked`, no call); after the call, `reason` and `quote` are scanned too (hit → `blocked`).

- [ ] **Step 1: Write failing tests** `returns the parsed label from one call`, `a post with an override phrase is blocked before any model call` (mock `calls === 0`), `a literal </post> and a full-width ＜/post＞ cannot close the block`, `post text sits after the stable system prompt and inside <post>`, `fallback output is reported as fallback, not as a label`, `an injected reason or quote is blocked`, `cacheKey changes with model, fit or prompt version`, `toBuyerStage maps labels to P1/P2/No`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit — `feat(listener): S01 classifier step, scanned and delimited, cached by content hash`.

### Task 8 (5b): Run budget (cheap P07) and the run service

**Files:** Create `agents/src/listener/budget.ts`, `agents/src/listener/run.ts` (split into `collect.ts` and `classify-write.ts` if it passes 400 lines); Test `agents/tests/listener-budget.test.ts`, `agents/tests/listener-run.test.ts`

**Interfaces:**
- `RunBudget = { maxModelCalls: 200; maxInputTokens: 300_000; maxOutputTokens: 120_000; maxPages: 100; maxPaidCalls: 0; maxEmbedTexts: 300 }` (defaults are guesses, overridable by env `LISTENER_MAX_*`; recorded in the run's `quote`).
- `createBudget(b: RunBudget, price?: { inPerMTok: number; outPerMTok: number }): { quote(kind: "model"|"page"|"paid"|"embed", est: { inputTokens?: number; outputTokens?: number; n?: number }): boolean; spend(kind, actual): void; spent(): Spent; costUsd(): number | null }`. Estimates: input = chars / 4, output = `maxOutputTokens` of the call. `quote` is called before every model, embedding, page and paid call; `false` stops the run with `stop_reason: "budget"`. No price set → `cost_usd` null and tokens recorded (free hosted models report no dollar cost).
- `type ListenerDeps = { adapters: SourceAdapter[]; store: ListenerStore; ledger: LedgerStore; classify: Classify; embedder?: Embedder; briefs: { latest(projectId): Promise<Brief | null> }; clock: Clock; budget: RunBudget; ids?: () => string; log: (event: { rule: string; count?: number; runId: string }) => void }`
- `collect(deps, run): Promise<{ postIds: string[]; counts }>`: for each adapter × query × page: skip if `jobDone(jobKey)`; `quote("page")` (and `"paid"` when `adapter.paid`); `search`; per hit: negatives filter → pre-fetch freshness (id estimate / source date, stale → dropped, never fetched) → insert-or-ignore on external id → url/near dedup → `fetch` with one retry on `transient` → post-fetch freshness on page text (stale → `stale_after_fetch`) → normalise → `ledger.addSource({ sourceType: "post", threadKey: canonicalUrl, ... })` → post row. Errors: `auth`/`payment` → cancel the rest of the run (`stop_reason: "source_auth"` / `"source_payment"`); `blocked` page → count `blocked`, skip; a failing query → job `failed`, rule `query_failed`, continue. Page counter gives "x of y pages read".
- `classifyAndWrite(deps, runId, postIds)`: per post (not viral): cache lookup → `quote("model")` → `classify` → `putCached` → `saveSignal`; if `fit` and label ≠ other and the quote is a substring of the stored source text → `ledger.addEvidence({ kind: "observed", confidence: 0.6 for high intent, 0.4 otherwise, quote })`, else rule `quote_not_in_post`; blocked → signal label `other`, rule `injection_suspected`, no evidence. Then `quote("embed")` → `embedPending(ledger, embedder, { model: embedModelId() })` (skipped with rule `embed_skipped` when no embedder).
- Run record `counts`: `{ queries, pagesTotal, pagesRead, hits, fetched, newPosts, duplicates, nearDuplicates, staleBeforeFetch, staleAfterFetch, ageUnknown, negative, viral, blocked, notFound, classified, cached, injectionBlocked, evidence, quoteNotInPost, embedded }`; `log` holds `{ rule, count }` entries only.

- [ ] **Step 1: Write failing tests** (budget) `quote refuses once calls or tokens would pass the cap`, `cost is null without a price and computed with one`; (run, memory stores, fake classifier and fake embedder) `stale hits are dropped before fetch` (fetch spy never called for them), `stale after fetch is counted separately`, `a 401 cancels the remaining jobs`, `a 402 cancels the remaining jobs`, `a blocked page is counted and skipped`, `one failing query does not stop the others`, `a transient fetch is retried once`, `self-promotion and negative keywords are dropped by rule name`, `cross-post near-duplicate is stored once`, `viral posts are stored but not classified`, `a cached classification makes no model call`, `the budget stops the run mid-way with stop_reason budget`, `evidence quote is a real span of the stored post text`, `a classifier quote not in the post gives no evidence`, `injection post gets no signal label and no evidence`, `embedPending is called once per new content hash`, `log entries contain rule names and counts only` (asserts no fixture text, query or URL appears in the captured log).
- [ ] **Step 2–4:** `npx vitest run tests/listener-budget.test.ts tests/listener-run.test.ts` FAIL → implement → PASS.
- [ ] **Step 5:** Commit — `feat(listener): run budget and run service (collect, classify, write)`.

### Task 9 (5b): Workflow, schedule (P15) and idempotency

**Files:** Create `agents/src/listener/workflow.ts`, `agents/src/listener/schedule.ts`, `agents/src/listener/real.ts`; Modify `agents/src/mastra/factory.ts` (optional `listener?: { workflow }`), `agents/src/mastra/index.ts` (register `listenerRun` with the replay adapter only when `LISTENER_REPLAY_DIR` is set, else with no adapters; create no schedule at boot); Test `agents/tests/listener-workflow.test.ts`

**Interfaces:**
- `runKey(projectId, queryHashes: string[], windowFrom: Date, now: Date) = sha256(projectId + sorted hashes + windowFrom ISO + hour bucket "YYYY-MM-DDTHH")`; `jobKey(source, queryHash, windowFrom, now, page) = sha256(...)` (the same key a paid adapter will send as its idempotency key in 5c).
- Window: `windowFrom = max(lastFinishedWindowEnd ?? now - maxAgeDays, now - maxAgeDays)`, `windowTo = now`, so a skipped fire widens the next window.
- `createListenerWorkflow(deps)`: id `listenerRun`, input `{ projectId: string }`, steps `claim` → `collect` → `classifyAndWrite` → `finish`; each step passes ids and counts only. `claim` returns early with `{ status: "duplicate" }` when the store says so. `finish` writes the run record (status, counts, tokens, cost, log) and returns it.
- `ensureListenerSchedule(mastra, projectId, { cron = "0 6 * * *", timezone = "UTC" })`: schedule id `listener-<projectId slug>`; `get` first, `create({ id, workflowId: "listenerRun", cron, timezone, inputData: { projectId } })` only if absent (verify duplicate-id behaviour against `reference-schedules-overview.md` while building and record it).

- [ ] **Step 1: Write failing tests** `two sequential fires in the same hour: the second is a duplicate and calls neither adapter nor classifier`, `concurrent duplicate fire is a no-op` (two `start()` at once, one claims), `a fire in the next hour runs and finds no new posts`, `skipped fire widens the next window`, `resumed run counts each post once` (first run throws after `collect`, lease expires via the clock, second run finishes; `newPosts` and classifier calls equal a clean run's), `step outputs carry no post text` (serialise every step result; no fixture text appears), `ensureListenerSchedule is idempotent` (real `Mastra` with the in-memory store: called twice → one schedule).
- [ ] **Step 2–4:** `npx vitest run tests/listener-workflow.test.ts` FAIL → implement → PASS; `npm run typecheck`.
- [ ] **Step 5:** Commit — `feat(listener): listenerRun workflow, idempotent schedule (P15)`.

### Task 10: Exit check with the network blocked, and the eval script

**Files:** Create `agents/tests/listener-exit.test.ts`, `agents/scripts/eval-listener.ts`, `agents/fixtures/listener/briefs.json` (4 synthetic niche Briefs: finance, language, pet, skincare; invented values); Modify `agents/package.json` (`"eval:listener": "tsx scripts/eval-listener.ts"`), `agents/.gitignore` (`fixtures/listener/results/`)

- `listener-exit.test.ts` (runs in CI): `beforeAll` replaces `globalThis.fetch` and `net.Socket.prototype.connect` and `dns.lookup` with functions that throw `network disabled in test`; a sanity test proves a `fetch` to `http://example.com` throws. Then, per synthetic Brief, the full `listenerRun` workflow on the synthetic fixtures (memory stores, fake classifier via mock model, fake embedder): `posts are normalised and deduplicated`, `stale pages are dropped before fetch`, `the same fire twice is idempotent`, `cost per project per day is recorded` (`costPerDay` returns one row with calls and tokens), `every evidence quote is a span of its source`. Plus `describe.skipIf(!g1)`: the same run on `research/g1-runs` with clock `2026-11-04T12:00:00Z` asserting counts only.
- `eval-listener.ts` (local only, on demand, refuses `DEPLOY_ENV=production`): (a) replay run on g1-runs for the 4 synthetic Briefs (project ids `eval-listener-<niche>`, memory stores, real cheap-tier classifier) → per run: x of y pages read, fresh / stale-before-fetch / stale-after-fetch / unknown, new, duplicates, calls, tokens; (b) classifier on the 64 labelled titles (`LISTENER_LABELS` or `/home/yassinegprd/wisentry/docs/agents/g1-pilot-labels.csv`), title only: precision and recall for P1+P2 vs No and for P1 vs rest, confusion matrix, n, Wilson 95% (reuse the `wilson` formula from `scripts/eval-verifier.ts`, moved to `src/listener/stats.ts` if a second caller needs it), fallback and blocked counts, tokens. Writes JSON to `fixtures/listener/results/` (gitignored); prints counts and rates only, never titles or text. States in the output that labels are the assistant's `my_label_P1_P2_No` and `YOUR_LABEL` is empty.
- [ ] **Step 1:** Write `listener-exit.test.ts` → run, FAIL until Tasks 1–9 are wired; then PASS: `npx vitest run tests/listener-exit.test.ts`.
- [ ] **Step 2:** Write `eval-listener.ts`; run `npm run eval:listener` once (64 classifier calls plus the replay runs on free Ollama Cloud models; this is the small eval). Record numbers, no tuning.
- [ ] **Step 3:** Commit test, script, briefs fixture, package.json, .gitignore — `test(listener): exit check with network blocked; eval:listener`.

### Task 11: Reviews, fixes, gates, docs

- [ ] **Reviews (subagents, after Task 10):** `ecc:silent-failure-hunter` (sonnet, medium) on `src/listener/`; `ecc:typescript-reviewer` (sonnet, medium) on the branch diff; `ecc:database-reviewer` (sonnet, medium) on `0005_listener.sql` and `store-pg.ts`; `ecc:security-reviewer` (opus, high) on the path post text → normalise → scan → classifier prompt → signal/evidence/ledger and on the replay reader. During Tasks 1–9, `ecc:tdd-guide` (sonnet, medium) checks each task's tests before its implementation. Each accepted finding gets a failing test first, then the fix, committed per finding group.
- [ ] **Gates (evidence, not claims):** root `npm run lint && npm run build && npm test`; `(cd agents && npm test && npm run typecheck)`; `(cd infra && npm test)`; `docker build --build-arg NEXT_PUBLIC_SITE_URL=... --build-arg NEXT_PUBLIC_TURNSTILE_SITE_KEY=... .` (default web image); `docker compose up -d --build` then `npm run db:migrate` shows `applied 0005_listener.sql` and `curl` on agents `/health` returns ok; `docker compose down` after.
- [ ] **Docs:** `04-build-order.md` section 8 brick 5 row (5a and 5b built, what is left); `02-agent-design.md` D04 card plus S01, S15, S16 "as built" rows (form, files, thresholds, context decisions, skills consulted: `project-development`, `context-degradation`, `context-optimization`, `evaluation`, `advanced-evaluation`, `tool-design`); new `04` section 12 "Brick 5 findings" numbered from 49 (at least: label file location and title-only sample, the 0-of-64 overlap, date coverage of pages versus snippets, `UNIQUE` widened to include the project, scheduler delivery semantics, review findings, eval numbers with tokens). Fix the doc line in 04 3.1 that places `g1-pilot-labels.csv` inside g1-runs. Commit docs by path.
- [ ] **Final report** (150 words or fewer): exit-check evidence, classifier precision/recall with n and Wilson intervals (title-only, assistant labels, `YOUR_LABEL` empty), cost per project per day in tokens, eval and review token figures, what 5c holds. Nothing pushed.

## What 5c holds (not in this plan)

- Linkup adapter (plan B, rung 4) with the `jobKey` sent as the idempotency key, paid-call quotes, and the terms answer (flag 2a) first.
- Free open API adapters (rung 2: Hacker News, Bluesky, Mastodon) after each terms check, and the RSS/Atom feed adapter (rung 3).
- Live page fetch for permitted pages through the existing fetch layer (SSRF guard, robots), the live retry and throttle.
- The free rule-score pre-filter before S01 (04 3.2), with weights rebuilt from founder labels once `YOUR_LABEL` is filled.
- Running on the 4 niche Briefs with live sources, a re-measured classifier on founder labels and paid models, dollar pricing per run, and wiring `ensureListenerSchedule` into Brief finalize.

## Verification (end to end)

1. `cd agents && npx vitest run tests/listener-exit.test.ts` passes with fetch, sockets and DNS blocked (the sanity test proves the block).
2. `cd agents && npm test && npm run typecheck`; root lint, build, test; infra tests.
3. Compose smoke: migration 0005 applies once and a second `db:migrate` applies nothing; agents `/health` ok.
4. `npm run eval:listener` locally: report JSON under `fixtures/listener/results/` (gitignored), numbers copied into section 12.
5. `git status` shows no g1-runs or label-sheet content staged; `git grep` for three random fixture-external strings from g1-runs returns nothing.
