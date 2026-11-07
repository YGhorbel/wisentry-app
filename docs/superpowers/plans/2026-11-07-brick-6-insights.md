# Brick 6: Insight modes (I10 explore, segments, objections; I01 Theme Clusterer; I05 Quote Miner) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (native, recommended) or superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax. After approval this file is copied to `docs/superpowers/plans/2026-11-07-brick-6-insights.md` (first commit).

**Goal:** Three insight workflows (`insightSegments`, `insightObjections`, `insightExplore`) that turn ledger evidence and Listener signals into `Claim[]` citing ledger ids, send every claim through `verifyClaims`, ship only verified or downgraded claims as Insights, and turn everything else into gaps; with I01 (cluster in code, one cheap label call per cluster), I05 (quotes picked by id, never rewritten), read-only project-scoped tools, and a run budget checked before every model and embedding call.

**Architecture:** Services first in `agents/src/insights/` (all injectable: ledger, listener store, briefs, embedder, agents, judge, clock). One shared mode runner does generate → tripwire check → `verifyClaims` → insights and gaps → save. Each mode is its own workflow whose steps pass ids and numbers only. Segments and objections use **no-tool** agent steps on precomputed themes and quotes; explore is the only **tool-using** agent (read-only tools, `maxSteps` 4), as 02 section 1 lists I10. No supervisor, no specialists (`multi-agent-patterns` gate in 02 5.5: no A/B evidence exists). Insight runs, themes and insights are stored (migration 0007) so brick 7 can read them.

**Tech stack:** `@mastra/core` 1.82.0 (Agent with tools and `structuredOutput`, `createTool` with `requestContext`, processors `processInputStep` and `processOutputResult`, workflows with suspend/resume), zod 4, pg + pgvector, vitest 5. No new dependencies.

**Spec:** `04-build-order.md` (1, 3 brick 6, 5, 8, 10 to 12, D9); `01-architecture.md` (2, 6.4, 6.4.1); `02-agent-design.md` (3, 3.1, 5.3, 5.4, 5.5, 6 rows I01/I05/I10, 8, 9, 11); brick 4 and 5 plans; `session-rules.md`; the founder's launch message.

## Context

Bricks 4 (ledger, Verifier, guard) and 5 (Listener, signals, evidence) are built. Nothing yet turns evidence into claims: the guard is attached to no agent and `verifyClaims` has no caller (finding 41). Brick 6 is that first caller and the input to the report (brick 7).

## Step 0 (after approval, before any code)

```bash
git switch -c feat/brick-6-insights feat/brick-5-listener
```
Then copy this plan to `docs/superpowers/plans/2026-11-07-brick-6-insights.md`. No push, no PR, no merge to main without your OK.

## Decisions taken in planning (reject at approval if you disagree)

1. **D9: objections are in scope for the MVP** (your instruction). Recorded in `handoff.md` and the 04 D9 row in Task 0.
2. **Clustering reads neighbours through a new `nearestToEvidence(projectId, evidenceId, k)`** on `LedgerStore`: the same SQL as `nearest` but the query vector is the stored row's own vector, so no vector leaves Postgres and nothing is re-embedded. Clusters are connected components of a mutual-kNN graph (k 5) with cosine ≥ `minSim` (0.60 for Cohere v4, a guess from the D12 separation 0.645 vs 0.551; configurable `INSIGHT_CLUSTER_MIN_SIM`), size ≥ 3 (the segment and objection threshold), largest 8 kept.
3. **Explore quote = suspend/resume** (your answer): step `quote` computes the quote (numbers only) and suspends; `resume({ approve: true })` runs it, `approve: false` ends the run `cancelled` with stop reason `quote_declined`.
4. **Guard trip = the whole answer is dropped, no retry** (fail closed). The run records gap `guard_blocked`; nothing from that answer reaches `verifyClaims`. How often it trips is a reported number, not tuned.
5. **Live eval on the 4 synthetic golden Briefs only** (your answer). No g1-runs text goes to a model. Without AWS credentials (`AWS_ACCESS_KEY_ID` or `AWS_PROFILE`) the eval says so and runs **filter-only**: no query embedding, no clustering (themes skipped, counted `clusteringSkipped`), modes see the filtered items in one block.
6. **Groundedness judge** for the eval = a second `makeJudge` instance on `evalJudgeModel()` (nemotron-3-ultra; `assertEvalJudgeIndependent`), run on shipped claims only. Score = supported / shipped, with Wilson 95%. Its bar is set to the first run's lower Wilson bound, written into 04 section 13, not enforced on later runs until you decide.
7. Workflows are registered only when `INSIGHTS_ENABLED=1` (like `LISTENER_REPLAY_DIR`), and insight agents are registered only for Studio: Mastra's REST routes would skip the guard's request context and the budget (findings 21, 58). Ownership checks wait for D3.

## Global constraints

- Throwaway ids only: tests `test-insight-<random>`, evals `eval-insight-<scenario>`. Delete only rows created under your own throwaway id; never touch other rows.
- Migration `agents/migrations/0007_insights.sql` (0007 is the next free number: 0001 to 0006 exist), applied only by `agents/scripts/migrate.ts`, never `drizzle-kit migrate`.
- Logs and workflow step inputs/outputs: ids, counts and rule names only. Never emails, idea text, Brief values, queries, URLs, quotes, labels or post bodies. Failures via `logFailure` (`src/brief/log.ts`). Agent spans still store prompt text (finding 7), so tests and evals use synthetic data only.
- g1-runs and the label CSV are never read, committed, printed or put in fixtures by this brick.
- Every tool and store read is scoped by the request context key `LEDGER_PROJECT_KEY` (`src/ledger/guard.ts`) or by the workflow's own `projectId`, never by a model-supplied project id.
- Generators: labeller and quote miner `modelFor("cheap")`; segments, objections and explore `modelFor("mid")`. Judge `verifierModel()`; `assertVerifierIndependent()` runs at wiring. All structured output uses `jsonPromptInjection: true` and `errorStrategy: "fallback"` (the guard reads the text: finding 41).
- Files under 500 lines. Commit explicit paths only, never `git add -A`. Commit messages end with the Co-Authored-By line.
- Accuracy is not a goal (memory: accuracy deferred until paid models): report numbers with n and Wilson 95%, no prompt or model tuning.
- Not in scope: report builder (brick 7), UI, validate and digest modes, live sources (5c), Country Opportunity.
- Before Mastra code: load `mastra-tools`, `mastra-agents`, `mastra-structured-output`, `mastra-processors-guardrails`, `mastra-workflows`, `mastra-workflow-suspend-resume`, `mastra-evals` for their task and verify each API against `agents/node_modules/@mastra/core/dist/docs/references/` (`reference-tools-create-tool.md`, `reference-processors-processor-interface.md`, `docs-agents-structured-output.md`, `docs-workflows-suspend-and-resume.md`). Context skills per 02 section 11: `tool-design` (tools), `context-optimization` and `context-degradation` (ids and short delimited quotes, poisoned context), `multi-agent-patterns` (gate only), `evaluation` and `advanced-evaluation` (judge), `project-development` (cheap first, quote first).

## Mode caps and budget (guesses, recorded in each run's `quote`)

| Mode | Item cap | Max clusters | Max claims per answer | Max model calls (incl. judge) | Max input / output tokens |
|---|---|---|---|---|---|
| segments | 120 | 8 | 12 | 40 | 120k / 40k |
| objections | 80 | 8 | 12 | 40 | 100k / 40k |
| explore | 150 | n/a | 12 | 30 (agent steps ≤ 4) | 120k / 30k |

Embedding cap 300 texts per run (pending evidence of the project plus query embeds). Env overrides `INSIGHT_MAX_*`. Built on `createBudget` / `RunBudget` from `src/listener/budget.ts` (no new budget code). The quote is checked before every labeller, quote-miner, generator step, judge and embedding call.

## Review focus (failure modes no spec line tests; each has a test in its owning task)

1. The model passes `projectId: "<other project>"` inside a tool call, or the request context has no project: the tool reads only the context project, or returns a typed error with no data (Task 3).
2. A stored quote contains `</quote>`, full-width `＜/quote＞` or an override phrase on its way to the labeller or a mode agent: defanged inside its block, and an injected label is dropped (theme unlabelled, rule `label_injection`) (Tasks 4, 6).
3. The budget runs out between two steps of the explore tool loop: the next model call is never made, nothing partial ships, the run ends `cancelled` with `stop_reason: "budget"` (Task 6).
4. The judge is down for every claim: 0 shipped, every claim a gap `judge_unavailable`, the run is `done` with `counts.unverified` set and the workflow result says so (Task 6).
5. An empty ledger, or evidence all outside the window: no model or embed call, run `done` with gap `no_evidence` (Task 7).

---

### Task 0: Branch, plan copy, D9

**Files:** `docs/superpowers/plans/2026-11-07-brick-6-insights.md` (copy), `docs/handoff.md` (D9 line under "Agent system decisions"), `docs/agents-system/04-build-order.md` (D9 row: "Decided 2026-11-07: objections in MVP scope (founder); experiments stay brick 10").
- [ ] Step 0 command above, copy, edit both docs.
- [ ] Commit those three paths — `docs(brick6): plan, D9 decided (objections in MVP)`.

### Task 1: Contracts, migration 0007, insight store

**Files:** Create `agents/src/insights/schema.ts`, `agents/src/insights/store.ts` (interface + memory), `agents/src/insights/store-pg.ts`, `agents/migrations/0007_insights.sql`; Test `agents/tests/insight-schema.test.ts`, `agents/tests/insight-store.test.ts` (one contract suite for both; pg part `describe.skipIf(!pool)` as in `ledger-store.test.ts`, ids `test-insight-<random>`, cleanup deletes only those ids).

**Interfaces (produces):**
- `InsightMode = z.enum(["explore","segments","objections"])`; `InsightType = z.enum(["segment","objection","demand","competitor"])`.
- `INSIGHT_RUN_ID_RE = /^irun_[a-z0-9]{20}$/`, `THEME_ID_RE = /^thm_[a-z0-9]{20}$/`, `INSIGHT_ID_RE = /^ins_[a-z0-9]{20}$/` and `new*Id()` (reuse the `suffix` pattern of `ledger/schema.ts`).
- `DraftClaimSchema = z.object({ text: z.string().max(400), claimType: ClaimType, evidenceIds: z.array(z.string()).min(1).max(10), strength: Strength, kind: z.enum(["observed","inferred"]) }).strict()`; `InsightAnswerSchema = z.object({ claims: z.array(DraftClaimSchema).max(12) }).strict()` (agent output; ids are re-checked by the guard and the Verifier, so the schema does not regex them).
- `Theme = { id, projectId, runId, label?: string (≤ 60), evidenceIds: string[] (3..40), size: number }`.
- `Insight = { id, projectId, runId, type: InsightType, claimId: string (clm_), themeId?: string, confidence: "high"|"medium"|"low" }` (confidence: verified + strong → high; verified moderate or downgraded strong → medium; else low).
- `Gap = { reason: string (rule name), claimId?: string, themeId?: string }`.
- `InsightRunRecord = { id, projectId, mode, status: "running"|"suspended"|"done"|"cancelled"|"failed", stopReason?, quote, counts: Record<string, number>, calls, inputTokens, outputTokens, costUsd: number|null, gaps: Gap[], startedAt, finishedAt? }`.
- `interface InsightStore { startRun(r): Promise<string>; saveThemes(projectId, runId, themes: Theme[]): Promise<void>; saveInsights(projectId, runId, ins: Insight[]): Promise<void>; finishRun(projectId, runId, f): Promise<void>; getRun(projectId, runId); getThemes(projectId, runId); getInsights(projectId, runId) }` — every method project-scoped; rows read back are zod-validated.

Migration 0007 (all `IF NOT EXISTS`, schema `app`, every table keyed by `project_id`, composite FKs like 0004): `insight_runs (id PK, project_id, mode check, status check, stop_reason, quote jsonb, counts jsonb, calls, input_tokens, output_tokens, cost_usd numeric(12,6) null, gaps jsonb, started_at, finished_at, UNIQUE(project_id, id))` + index `(project_id, started_at)`; `insight_themes (id PK, project_id, run_id, label text check length ≤ 60, evidence_ids jsonb, size int, FK(project_id, run_id))`; `insights (id PK, project_id, run_id, type check, claim_id, theme_id null, confidence check, FK(project_id, run_id), FK(project_id, claim_id) → app.claims if 0004's keys allow it, else a check in code noted for the DB review)`; plus `CREATE INDEX IF NOT EXISTS evidence_project_published ON app.evidence (project_id, published_at)` for the window filter.

- [ ] **Step 1: Failing tests** `draft claim schema rejects extra keys and more than 12 claims`, `insight confidence follows status and strength`, (both stores) `a run of another project is invisible`, `themes and insights round-trip and are validated on read`, `finishRun records counts, tokens and gaps`, `migration 0007 is idempotent and keys every table by project` (reads the SQL as in `listener-post.test.ts`).
- [ ] **Step 2:** `cd agents && npx vitest run tests/insight-schema.test.ts tests/insight-store.test.ts` → FAIL (modules missing).
- [ ] **Step 3:** Implement; `npm run db:migrate` against the Compose db applies `0007_insights.sql`.
- [ ] **Step 4:** Same command → PASS (pg suite runs locally).
- [ ] **Step 5:** Commit the 4 source files, migration and 2 tests — `feat(insights): contracts, migration 0007, insight run store`.

### Task 2: Read paths on the ledger and listener stores; judge budget cause

**Files:** Modify `agents/src/ledger/store.ts`, `agents/src/ledger/judge.ts`, `agents/src/listener/store.ts`, `agents/src/listener/store-pg.ts`; Test `agents/tests/ledger-store.test.ts` (extend), `agents/tests/listener-store.test.ts` (extend).

**Interfaces (produces):**
- `LedgerStore.searchEvidence(projectId: string, q: { vector?: number[]; k: number /* 1..150 */; language?: string; from?: string; to?: string; kinds?: Kind[] }): Promise<{ id: string; score?: number }[]>` — with `vector`: cosine order with the filters in the `WHERE`, same iterative-scan transaction as `nearest`; without: newest `published_at` first. Filters are bound parameters only.
- `LedgerStore.nearestToEvidence(projectId: string, evidenceId: string, k: number): Promise<{ id: string; score: number }[]>` — the row's own stored vector; excludes itself; unknown or unembedded id → `[]`.
- `ListenerStore.signals(projectId: string, q: { labels?: SignalLabel[]; fitOnly?: boolean; withEvidence?: boolean; limit: number /* ≤ 200 */ }): Promise<Signal[]>` (memory and pg).
- `JudgeResult` unverified `cause` gains `"budget"` (the Verifier already maps any unverified to `judge_unavailable`).

- [ ] **Step 1: Failing tests** (both stores each) `searchEvidence filters by language, window and kind`, `searchEvidence with a vector orders by cosine and never returns another project's row`, `nearestToEvidence excludes the row itself and other projects`, `an unembedded id has no neighbours`, `signals filters by label and fit and is project-scoped`.
- [ ] **Step 2–4:** `npx vitest run tests/ledger-store.test.ts tests/listener-store.test.ts` FAIL → implement → PASS.
- [ ] **Step 5:** Commit the 4 sources and 2 tests — `feat(ledger,listener): filtered evidence search, neighbours by id, signal reads`.

### Task 3: Read-only tools, project-scoped by request context

**Files:** Create `agents/src/insights/search.ts`, `agents/src/insights/tools.ts`, `agents/src/insights/prompt.ts` (shared delimiting); Test `agents/tests/insight-tools.test.ts`.

**Interfaces (produces):**
- `prompt.ts`: `defang(s)` (NFKC, control chars stripped, `<`/`</` + `quote|theme|brief|evidence` → `[tag`, pattern of `listener/classifier.ts`), `quoteBlock(e: { id: string; quote: string }, max = 280): string` → `<quote id="ev_…">…</quote>`, `briefBlock(brief: Brief): string` (product, problem, audience, competitors, keywords, only fields not `missing`, each clipped).
- `search.ts`: `type InsightReadDeps = { ledger: LedgerStore; listener: Pick<ListenerStore,"signals">; briefs: { latest(projectId): Promise<Brief|null> }; embedder?: Embedder; budget: Budget }`; `searchEvidenceFor(deps, projectId, q: { query?: string; language?; from?; to?; kinds?; k }): Promise<EvidenceItem[]>` where `EvidenceItem = { id, quote (≤ 280, defanged; a quote with a `scanForInjection` hit is replaced by "[withheld]" and counted), language?, publishedAt?, kind, score? }`. A `query` embeds once with purpose `"query"` after `budget.quote("embed", { n: 1 })`; no embedder → filters only, `semantic: false` in the result.
- `tools.ts`: `projectFrom(ctx): string | undefined` (reads `LEDGER_PROJECT_KEY`); `createInsightTools(deps): { searchEvidence, getSignals, getBrief }` via `createTool`. Input schemas are `.strict()` and have **no** project field (a model-sent `projectId` is a validation error, never used). No project in context → `{ error: "no_project" }` and no store call. Outputs: `searchEvidence` → `{ items: EvidenceItem[] }` (k ≤ 20); `getSignals` → `{ items: { postId, label, intentStrength, fit, evidenceId? }[] }` (no reason text, limit ≤ 50); `getBrief` → `{ brief: string }` (the delimited `briefBlock`). Descriptions follow `tool-design`: what it returns, limits, that results are data.

- [ ] **Step 1: Failing tests** `a tool reads only the request-context project`, `a projectId argument from the model is rejected by the schema`, `no project in context returns no_project and makes no store call`, `searchEvidence caps k at 20 and filters by language, window and kind`, `searchEvidence without an embedder is filter-only and says so`, `a query embed is refused when the budget is spent`, `an injected quote is withheld`, `a literal </quote> or full-width ＜/quote＞ cannot close the block`, `getSignals returns ids and labels only`.
- [ ] **Step 2–4:** `npx vitest run tests/insight-tools.test.ts` FAIL → implement → PASS.
- [ ] **Step 5:** Commit — `feat(insights): read-only evidence, signal and brief tools scoped by request context`.

### Task 4: I01 Theme Clusterer (code) and its labelling step

**Files:** Create `agents/src/insights/cluster.ts`, `agents/src/insights/label.ts`; Create `agents/tests/helpers/insight-fakes.ts` (`bagOfWordsEmbedder()`: hashed word counts into 1024 dims, deterministic, so overlapping synthetic quotes are close; `scriptedModel(fn: (prompt: string) => string)` on top of `mockModel`, reading `state.lastOptions` for the prompt); Test `agents/tests/insight-cluster.test.ts`, `agents/tests/insight-label.test.ts`.

**Interfaces (produces):**
- `clusterEvidence(ledger: Pick<LedgerStore,"nearestToEvidence">, projectId: string, ids: string[], opts?: { k?: 5; minSim?: 0.6; minSize?: 3; maxClusters?: 8 }): Promise<{ clusters: string[][]; unclustered: number }>` — mutual-kNN edges above `minSim`, connected components, ids sorted inside a cluster, clusters by size then first id (stable).
- `prepareEmbeddings(deps, projectId, budget): Promise<{ embedded: number; skipped: boolean }>` — `budget.quote("embed", { n: pending })` then `embedPending(ledger, embedder, { projectId, model: embedModelId() })`; no embedder → `skipped: true`.
- `LabelOutputSchema = z.object({ reason: z.string().max(200), label: z.string().max(60), usedEvidenceIds: z.array(z.string()).max(10) }).strict()`; `createThemeLabeller(model, knownIds)`: id `insight-theme-labeller`, no tools, `UnicodeNormalizer`, output processor `EvidenceIdGuard({ knownIds })` (fail closed; citation not required), `maxSteps: 1`, `temperature: 0`, 400 output tokens, 20 s. The caller sets `LEDGER_PROJECT_KEY` in the request context; a tripwire → `label_guard_blocked`.
- `labelTheme(agent, theme: { id; quotes: { id; quote }[] /* ≤ 8, each ≤ 160 chars */ }, budget): Promise<{ kind: "ok"; label: string; usage } | { kind: "dropped"; rule: "label_injection"|"label_foreign_id"|"label_fallback"|"label_error"|"budget" }>` — sees only `quoteBlock`s; label and reason scanned with `scanForInjection`; `usedEvidenceIds` must be a subset of the theme's ids.

- [ ] **Step 1: Failing tests** (cluster) `three paraphrased quotes form one cluster, an unrelated one stays out`, `clusters below minSize are dropped and counted`, `never more than maxClusters`, `stable order across runs`, `another project's evidence never joins a cluster`, `no embedder: clustering is skipped, not guessed`; (label) `one call per theme returns a short label`, `the prompt holds quotes only inside quote blocks`, `an injected label is dropped`, `a label citing an id outside the theme is dropped`, `a label citing an id not in the ledger trips the guard`, `fallback is reported as dropped, not as a label`, `budget refusal makes no model call`.
- [ ] **Step 2–4:** `npx vitest run tests/insight-cluster.test.ts tests/insight-label.test.ts` FAIL → implement → PASS.
- [ ] **Step 5:** Commit — `feat(insights): I01 theme clusterer in code and one label call per cluster`.

### Task 5: I05 Quote Miner

**Files:** Create `agents/src/insights/quotes.ts`; Test `agents/tests/insight-quotes.test.ts`.

**Interfaces (produces):**
- `shortlist(ledger, projectId, cluster: string[], n = 8): Promise<{ id: string; quote: string }[]>` — code: medoid-first order by `nearestToEvidence` score within the cluster, then distinct `threadKey` first (via `getSources`).
- `QuotePickSchema = z.object({ picks: z.array(z.object({ evidenceId: z.string(), quote: z.string().max(300) })).max(5) }).strict()`; `createQuoteMiner(model, knownIds)` (cheap, no tools, same settings and `EvidenceIdGuard` as the labeller; a tripwire → code fallback, counted `quote_guard_blocked`).
- `mineQuotes(agent, ledger, projectId, shortlisted, budget): Promise<{ quotes: { evidenceId: string; quote: string }[]; dropped: { rule: "quote_not_stored"|"foreign_id"|"injection_suspected"; n: number }[] }>` — a pick is kept only if `evidenceId` is in the shortlist **and** its `quote` (after `normalizeForQuote` from `brief/pipeline.ts`) is a substring of that row's stored quote; the kept text is the **stored** span (`getEvidence`), never the model's. Model failure or budget refusal → code fallback: the first 3 shortlisted, counted `quote_fallback`.

- [ ] **Step 1: Failing tests** `a rewritten quote is dropped as quote_not_stored`, `a trimmed real span is kept as the stored text`, `an id outside the shortlist is dropped`, `an injected pick is dropped`, `model failure falls back to the shortlist in code`, `shortlist prefers distinct threads`.
- [ ] **Step 2–4:** `npx vitest run tests/insight-quotes.test.ts` FAIL → implement → PASS.
- [ ] **Step 5:** Commit — `feat(insights): I05 quote miner (by id, stored spans only)`.

### Task 6: Budget processor, mode agents and the shared mode runner

**Files:** Create `agents/src/insights/budget-guard.ts`, `agents/src/insights/agents.ts`, `agents/src/insights/run.ts`; Test `agents/tests/insight-run.test.ts`.

**Interfaces (produces):**
- `RunBudgetGuard implements Processor<"run-budget-guard">`: `processInputStep({ steps, abort })` → `budget.quote("model", { inputTokens: est, outputTokens: maxOutputTokens })` before **every** step; `false` → `abort("Run budget spent", { metadata: { rule: "budget" } })`. Usage of earlier steps is read from `steps` and spent once; the caller spends the remainder after `generate` (4-chars-per-token fallback, finding 17). Verify `steps[].usage` in the installed docs first.
- `budgetedJudge(judge: Judge, budget): Judge` — refused quote → `{ kind: "unverified", cause: "budget" }`, else spends the reported usage.
- `createInsightAgents(models: { mid; cheap }, deps: { knownIds: LedgerStore["knownIds"]; tools: ReturnType<typeof createInsightTools>; budget: () => Budget })`: `insight-segments` and `insight-objections` (no tools, `maxSteps: 1`), `insight-explore` (the 3 tools, `maxSteps: 4`), each with input processors `[UnicodeNormalizer, RunBudgetGuard]` and output processor `[new EvidenceIdGuard({ knownIds, requireCitation: true })]`, temperature 0, 2,000 output tokens, 45 s. Instructions: themes, quotes and Brief are DATA inside blocks; every claim cites only ids shown; "insufficient evidence" means fewer claims, never invented ones.
- `runMode(deps: InsightDeps, input: { projectId; runId; mode; prompt: string; window?: { from; to } }): Promise<{ insights: Insight[]; gaps: Gap[]; counts; usage }>` — `generate(prompt, { requestContext: LEDGER_PROJECT_KEY = projectId, structuredOutput: { schema: InsightAnswerSchema, jsonPromptInjection: true, errorStrategy: "fallback" } })`; `result.tripwire` → gap `guard_blocked` (or `budget` when the budget guard tripped), nothing verified; fallback → gap `answer_fallback`; else draft claims → `ClaimInput` (mode window, `claimType` forced to `segment`/`objection` for those modes) → `verifyClaims({ projectId, runId, claims }, { store: ledger, judge: budgetedJudge(...), now })`; verified/downgraded → `Insight`; rejected/unverified/invalid → `Gap` with the Verifier's reason. `InsightDeps = InsightReadDeps & { insights: InsightStore; agents; judge: Judge; clock; caps; price? }`.

- [ ] **Step 1: Failing tests** (mock and scripted models, memory stores, `bagOfWordsEmbedder`, scripted judge) `an invented evidence id trips the guard end to end and nothing is verified`, `another project's evidence id trips the guard end to end`, `a malformed id trips the guard`, `the request context carries the run's project id`, `a planted unsupported claim with real ids is rejected by the Verifier and becomes a gap`, `supported claims ship as insights with their claim ids`, `partial claims ship downgraded with a caveat`, `judge outage: 0 shipped, all gaps judge_unavailable, counts.unverified set`, `budget spent between explore steps: no further model call, run cancelled budget, nothing shipped`, `every model and judge call was quoted first` (spy on `quote`), `segments mode cannot ship a non-segment claim type`, `log lines carry rule names and counts only` (no fixture text, label or Brief value in captured console output).
- [ ] **Step 2–4:** `npx vitest run tests/insight-run.test.ts` FAIL → implement → PASS; `npm run typecheck`.
- [ ] **Step 5:** Commit — `feat(insights): mode agents with evidence-id guard and run budget, shared mode runner through verifyClaims`.

### Task 7: Workflows per mode and wiring

**Files:** Create `agents/src/insights/workflows.ts`, `agents/src/insights/quote.ts`, `agents/src/insights/real.ts`; Modify `agents/src/mastra/factory.ts` (optional `insights?: { workflows: Record<string, Workflow>; agents?: Record<string, Agent> }`), `agents/src/mastra/index.ts` (register only when `INSIGHTS_ENABLED=1`; agents only when `studioUser`; `assertVerifierIndependent()`), `agents/.env.example` (`INSIGHTS_ENABLED=`, `INSIGHT_MAX_*=`, `INSIGHT_CLUSTER_MIN_SIM=`); Test `agents/tests/insight-workflow.test.ts`.

**Interfaces (produces):**
- `quoteInsightRun(deps, projectId, mode): Promise<InsightQuote>` — `{ mode, candidates, itemCap, estModelCalls, estInputTokens, estOutputTokens, estEmbedTexts, costUsd: number | null }` from candidate counts and the caps table (numbers only).
- `createInsightWorkflows(deps): { insightSegments, insightObjections, insightExplore }`; input `{ projectId }`; result `{ runId, status, stopReason?, counts, insightIds: string[], gapCount, calls, inputTokens, outputTokens, costUsd }`.
  - `insightSegments`: steps `start` (candidates = `searchEvidenceFor` kinds observed/inferred, newest first, item cap; none → gap `no_evidence`, no model call) → `themes` (`prepareEmbeddings`, `clusterEvidence`, `labelTheme` per cluster, `saveThemes`) → `quotes` (`shortlist` + `mineQuotes` per theme) → `generate` (`runMode` with the Brief block and themes as `<theme id label>` + quote blocks) → `finish`.
  - `insightObjections`: same chain; candidates = evidence of `signals({ labels: ["complaint","switching"], fitOnly: true, withEvidence: true })` plus `searchEvidenceFor` with the query "reasons people hesitate, complain or switch" when an embedder exists.
  - `insightExplore`: `quote` (computes `quoteInsightRun`, saves the run `suspended`, `suspend({ quote })`; resume schema `{ approve: boolean }`) → `explore` (`runMode` on the tool-using agent; prompt = Brief block + task, the agent searches) → `finish`.
  - Each step returns ids and numbers only; run text lives in the stores.
- `createRealInsightDeps({ pool, env })`: pg stores, `bedrockEmbedder` only when AWS credentials are present, models per tier, `makeJudge(createJudgeAgent(verifierModel()))`, caps and price from env.

- [ ] **Step 1: Failing tests** (memory stores, real `Mastra` with in-memory storage for suspend/resume) `segments finds the planted themes and ships segment insights`, `objections reads complaint and switching signals only`, `explore suspends with a quote and runs nothing before resume`, `explore resumed with approve false ends cancelled quote_declined with no model call`, `empty ledger: no model or embed call, gap no_evidence`, `item cap limits candidates and is counted`, `step inputs and outputs carry no evidence text, labels or Brief values` (serialise every step result; no fixture string appears), `workflows are not registered unless INSIGHTS_ENABLED=1`.
- [ ] **Step 2–4:** `npx vitest run tests/insight-workflow.test.ts` FAIL → implement → PASS; `npm run typecheck`.
- [ ] **Step 5:** Commit — `feat(insights): explore, segments and objections workflows; explore quote by suspend/resume; gated wiring`.

### Task 8: Golden Briefs, exit test with the network blocked, `eval:insights`

**Files:** Create `agents/fixtures/insights/golden/{finance,language,pet,skincare}.json` (synthetic, invented text: Brief fields; ~18 sources and ~30 evidence rows each across EN plus one FR/DE/ES row; 2 or 3 expected segments and 2 expected objections as evidence-key groups; one decoy theme below size 3; one injected quote; planted claims: one unsupported wording on real ids, one invented id), `agents/fixtures/insights/load.ts` (loads a golden file into memory or pg stores under a given project id, like `fixtures/claims/load.ts`), `agents/tests/insights-exit.test.ts`, `agents/scripts/eval-insights.ts`; Modify `agents/package.json` (`"eval:insights": "tsx scripts/eval-insights.ts"`), `agents/.gitignore` (`fixtures/insights/results/`).

- `insights-exit.test.ts` (CI): the network block of `listener-exit.test.ts` (fetch, `net.Socket.prototype.connect`, `dns.lookup` and `dns.promises.lookup` throw; a sanity test proves it). Per golden Brief, all three workflows with memory stores, `bagOfWordsEmbedder`, scripted generator (cites ids from its prompt, plus the two planted claims), scripted judge from the fixture labels: `0 unsupported claims shipped`, `the planted unsupported claim is stopped`, `the planted invented-id claim is stopped by the guard`, `every shipped claim cites only this project's ledger ids`, `every expected segment is found` (a shipped segment's evidence overlaps ≥ 50% with the expected group), `cost per run is recorded in tokens`.
- `eval-insights.ts` (local, on demand; refuses `DEPLOY_ENV=production`): project ids `eval-insight-<niche>`, memory stores; real cheap and mid models, real Verifier judge, groundedness judge (decision 6); Bedrock embedder only with AWS credentials, else prints `AWS credentials not found: filter-only run (no semantic search, no clustering)`. Planted claims are injected into one extra generation per Brief through the same guarded agent (a mock model replaying the real answer plus the plants), so the guard and the real Verifier must stop them. Reports per mode and in total: claims drafted, shipped, rejected, unverified, guard trips, unsupported shipped, planted stopped (2 of 2 per Brief expected), expected segments found (n, Wilson 95%), groundedness (supported / shipped, Wilson 95%), calls, tokens, seconds, embedder mode. Prints counts and rates only; JSON to `fixtures/insights/results/` (gitignored).
- [ ] **Step 1:** Write `insights-exit.test.ts` → `npx vitest run tests/insights-exit.test.ts` PASS.
- [ ] **Step 2:** Write `eval-insights.ts`; run `npm run eval:insights` once (free Ollama Cloud models, and Bedrock only if credentials are present). Record numbers; set the groundedness bar per decision 6; no tuning.
- [ ] **Step 3:** Commit fixtures, loader, test, script, `package.json`, `.gitignore` — `test(insights): golden Briefs exit check with the network blocked; eval:insights`.

### Task 9: Reviews, fixes, gates, docs

- [ ] **During Tasks 1–7:** `ecc:tdd-guide` (sonnet, medium) checks each task's tests before its implementation.
- [ ] **After Task 8, read only, in parallel:** `ecc:silent-failure-hunter` (sonnet, medium) on `src/insights/` and the Task 2 store changes; `ecc:typescript-reviewer` (sonnet, medium) on the branch diff; `ecc:database-reviewer` (sonnet, medium) on `0007_insights.sql`, `store-pg.ts` and the new ledger/listener SQL; `ecc:security-reviewer` (opus, high) on the path evidence text → `defang`/`quoteBlock` → labeller, quote miner and mode prompts → draft claims → `EvidenceIdGuard` → `verifyClaims`, and on tool project scoping. Each accepted finding: a failing test first, then the fix, committed per finding group.
- [ ] **Gates (evidence, not claims):** root `npm run lint && npm run build && npm test`; `(cd agents && npm test && npm run typecheck)`; `(cd infra && npm test)`; `docker build --build-arg NEXT_PUBLIC_SITE_URL=https://wisentry.us --build-arg NEXT_PUBLIC_TURNSTILE_SITE_KEY=<dev key name from .env, value not printed> .`; `docker compose up -d --build`, `npm run db:migrate` shows `applied 0007_insights.sql`, a second run applies nothing, agents `/health` ok; `docker compose down`.
- [ ] **Docs:** 04 section 8 brick 6 row; 02 5.5 I10 card plus "as built" rows for I01 and I05 (form, files, thresholds, context decisions, skills consulted and what they changed, supervisor gate not passed); 04 new section 13 "Brick 6 findings" numbered from 60 (at least: D9, the guard trip rate, filter-only or Bedrock, eval numbers with n, Wilson and tokens, the groundedness bar, review findings, what stays open). Commit docs by path.
- [ ] **Final report** (150 words or fewer): exit-check evidence, eval numbers with n and Wilson intervals, groundedness bar, embedder mode, token figures (eval and subagents). Nothing pushed.

## Verification (end to end)

1. `cd agents && npx vitest run tests/insights-exit.test.ts` passes with fetch, sockets and DNS blocked; the planted unsupported and invented-id claims are stopped on all 4 golden Briefs.
2. `cd agents && npm test && npm run typecheck`; root lint, build, tests; infra tests.
3. Compose smoke: 0007 applies once; agents boots healthy with and without `INSIGHTS_ENABLED`.
4. `npm run eval:insights`: JSON under `fixtures/insights/results/` (gitignored), numbers copied into 04 section 13; states whether Bedrock or filter-only was used.
5. `git status` shows nothing from g1-runs or results staged; every commit lists explicit paths.
