# Adding a workflow, a tool or a plugin under the harness

Brick H15 (queue 5, ADR "workflow harness shape"). This guide is for whoever adds a workflow, an agent tool, a source, an answer engine or a plugin to the agents package. It describes what the code does on `integration/overnight` today. Anything not built yet is marked **planned**, with the brick that will build it. Every path in backticks exists; `tests/plugin-guide-paths.test.ts` fails if one does not.

The standing rules in [session-rules.md](session-rules.md) still apply: test first, fakes only, no model, Bedrock, embedding or paid call in a test, and migrations through `agents/scripts/migrate.ts` (`npm run db:migrate`), never `drizzle-kit migrate`.

## 1. Where things are wired

- Workflows are built with Mastra `createWorkflow` in each module's `workflow.ts` (for example `agents/src/brief/workflow.ts`, `agents/src/listener/workflow.ts`, `agents/src/visibility/workflow.ts`, `agents/src/seo/workflow.ts`) or `agents/src/insights/workflows.ts`. They are registered in `buildMastra` in `agents/src/mastra/factory.ts`.
- Boot is `agents/src/mastra/index.ts`: it calls `assertBedrockOnly()` (any other model provider stops boot), then `loadRegistry()` (a bad registry stops boot), then builds Mastra.
- Schedules are in `agents/src/mastra/schedules.ts`.
- Stop and skip reasons are the P1 ids in `agents/src/reasons.ts`. The list is additive only: add a new id, never rename or reuse one.
- A new app table with a `project_id` column must be listed in `agents/src/privacy/tables.ts` (`PROJECT_TABLES`: data export and delete walk that list, and a test fails on a missing table).

## 2. Adding a workflow

1. Write the workflow test first with fake agents and fake deps (see the existing tests in `agents/tests/`).
2. Build the workflow with `createWorkflow`, add it to `buildMastra` in `agents/src/mastra/factory.ts`.
3. Hold spend before any paid call (section 4). Use the P1 reason ids for every stop or skip.
4. Add the run record hook (section 3): pass `rec` from `agents/src/mastra/index.ts` into the workflow factory and add `options: runRecordOptions(rec, { runKind, trigger? })` to its `createWorkflow` config. An inbox resume goes through `resumeWithRecord`.
5. If it reads untrusted text (pages, search results, tool output), give its agent an entry in `AGENT_GUARDS` in `agents/src/guards/registry.ts`. `agents/tests/guard-coverage.test.ts` fails on an agent without one.

### Planned workflow-harness work

- **H18 (planned)** passes the workflow run id to spend, so spend rows join the run record through `spend_events.wf_run_id` (the column already exists, see section 3).
- **H19 (built)** sweeps `running` rows with no progress for `RUN_ABANDON_AFTER_MINUTES` (default 30) to `abandoned` and releases their spend hold (`agents/src/harness/abandon.ts`, started in `agents/src/mastra/index.ts`). Progress is `heartbeat_at` (`agents/migrations/0038_runs_heartbeat.sql`), stamped by the run store on start, resume and step writes. A new workflow needs nothing extra. Setting `autoRestartActiveRuns` per workflow is still open.

## 3. The run record

### Tables (H1, built)

Migration `agents/migrations/0035_runs.sql` creates:

- `app.runs`: one row per workflow run. Columns: run_id, project_id, workflow_id, run_kind, trigger, parent_run_id, module_run_id, status, stop_reason, counts (jsonb), quote_usd, ceiling_usd, attempt, started_at, finished_at.
  - trigger is one of schedule, founder, resume, orchestrator, dev.
  - status is one of running, suspended, success, failed, cancelled, abandoned.
- `app.run_steps`: one row per step, with the 8 Mastra step statuses and a checked error_code pattern. Rows are kept 30 days (`RUN_STEPS_RETENTION_DAYS` in `agents/src/harness/store.ts`). **Planned (H3)**: nothing writes run_steps until H3, which also adds the sweep that deletes older rows.
- A nullable `spend_events.wf_run_id` column and an `app.run_costs` view that joins spend to runs.

Both tables are in `agents/src/privacy/tables.ts`. The store interface is `RunStore` in `agents/src/harness/store.ts` (start, finish, resume, get, list, putSteps, steps, cost), with a memory store in `agents/src/harness/store-memory.ts` and a Postgres store in `agents/src/harness/store-pg.ts`. Tests: `agents/tests/harness-store.test.ts` and `agents/tests/harness-schema.test.ts`.

### The runRecordOptions hook (H2, built)

H2 is built: `agents/src/harness/run-record.ts`.

- `runRecordOptions(deps, { runKind, trigger? })` returns Mastra workflow callbacks `onStart`, `onFinish` and `onError` that write the `app.runs` row. A workflow takes it as `options: runRecordOptions(rec, { runKind: "brief", trigger: "founder" })` in its `createWorkflow` config.
- The trigger comes from the request context key `wisentry.run_trigger` (`RUN_TRIGGER_KEY`), then the input, then the configured fallback.
- A store error is logged and never fails the run.
- `onStart` does not fire on resume, so the resume path (inbox approve) wraps the call in `resumeWithRecord`, which sets the row back to running with attempt + 1.
- A stop reason that is not a P1 id is stored as `unknown`.
- `agents/tests/harness-coverage.test.ts` (using `agents/src/harness/coverage.ts`) fails on any `createWorkflow({ ... })` without `options: runRecordOptions(...)`, and pins the workflow count with `toBe(11)`. A new workflow must raise that number.

## 4. Spend: holds, ceilings and caps

### Holds (P07, built)

Every paid run opens a hold before spending, through `openProjectBudget(deps, { projectId, runKind, runId, holdUsd })` in `agents/src/spend/project-budget.ts`. A single model call outside a run is wrapped with `charged()` in `agents/src/spend/charge.ts`. A run that dies without closing its hold frees those dollars after 1 hour (`HOLD_TTL_MS` in `agents/src/spend/project-budget.ts`).

New code reads its hold size with `holdUsdFromEnv(env, name, default)` from `agents/src/spend/config.ts`. The older run kinds (report, insights, listener, monitor) parse the env inline with the same rule: a number above 0, else the default.

| Kind | Env name | Default (USD) | Held per | Where |
|---|---|---|---|---|
| report | SPEND_HOLD_USD_REPORT | 0.75 | report run | `agents/src/report/real.ts` |
| enrich | SPEND_HOLD_USD_ENRICH | 0.25 | enrich run | `agents/src/enrich/company.ts` |
| brief | SPEND_HOLD_USD_BRIEF | 0.10 | Brief model call (extract or suggest) | `agents/src/brief/charge.ts` |
| onboarding | SPEND_HOLD_USD_ONBOARDING | 0.05 | onboarding model call | `agents/src/onboarding/charge.ts` |
| listener | SPEND_HOLD_USD_LISTENER | 0.50 | listener run | `agents/src/listener/run.ts` |
| insight | SPEND_HOLD_USD_INSIGHT | 0.40 | insight run | `agents/src/insights/workflows.ts` |
| monitor | SPEND_HOLD_USD_MONITOR | 0.05 | monitor run | `agents/src/monitor/run.ts` |
| visibility | none | the run's quote | visibility run | `agents/src/visibility/run.ts` |

Note that brief and onboarding hold per model call, not per run.

### Per-run ceilings (planned, H7)

The ceilings are report $0.75, enrich $0.25, brief $0.10 and onboarding $0.05, the same values as today's holds. **Planned (H7)**: a quote above the ceiling opens an inbox `quote` item instead of running, and the run record stores quote_usd and ceiling_usd (the columns exist in `app.runs`; nothing writes them yet).

### Monthly caps (built)

`spendCapsFromEnv` in `agents/src/spend/config.ts`: $5 per project per month (`SPEND_MAX_USD_MONTH_PROJECT`) and $50 in total (`SPEND_MAX_USD_MONTH_TOTAL`). A hold that would pass a cap is refused with reason `monthly_cap` or `total_cap`, and `monthlyCapMessage` builds the founder text. The report run turns that into an inbox `monthly_cap` item (`agents/src/report/real.ts`): at the total cap the only action is wait; at the project cap the actions are raise limit (by $5) and wait. Inbox gates are `GATES` in `agents/src/inbox/schema.ts`: quote, monthly_cap, brief_change, alert.

### Day caps (planned, H20 and H21)

Not in code yet. The founder decided:

- $1 per project per day and $10 per day in total.
- At the total day cap the only option is **wait**.
- At the project day cap, **raise limit** adds $1 for that UTC day only, never above the $10 total day cap.

The work is split across two bricks, both **planned**:

- **H20 (planned)**: the cap check inside the hold, a `project_limits.max_usd_day` column plus a one-day raise, the `day_cap` inbox gate, reason ids `day_cap` and `total_day_cap`, `dayCapMessage` next to `monthlyCapMessage`, and env defaults of 1 and 10 (SPEND_MAX_USD_DAY_PROJECT and SPEND_MAX_USD_DAY_TOTAL).
- **H21 (planned)**: the inbox refusal for every paid run kind.

Spend shows in Studio Settings > Usage (H22, planned). No new page, no sidebar item, no `/studio/spend` (replaces ADR #158 D3).

## 5. Adding a tool, source, engine or plugin: the registry (H6, built)

Everything the agents can call has a row in the tool registry, `agents/src/registry/`. The schema is in `agents/src/registry/schema.ts`; `buildRegistry` and `assertRegistry` are in `agents/src/registry/index.ts`. Tests: `agents/tests/registry.test.ts` and `agents/tests/registry-coverage.test.ts`.

### A registry row

- kind: plugin, source, answer_engine, agent_tool, mcp_server or widget.
- risk: any of read_public, read_founder_data, read_untrusted_text, paid_call, write_external, code_exec.
- terms: ok, internal_test_only, needs_review or blocked. `ok` needs a `termsCheckedOn` date.
- envNames (names only, never values), hosts, an optional price (typicalUsd, worstUsd), access (read or write), runTypes and `enabled(env)`.

The run types follow the terms (`runTypesFor`): ok runs in dev, internal_test and customer runs; blocked runs nowhere; internal_test_only and needs_review run in dev and internal_test only. An entry with paid_call never runs in a dev run. `enabled` is wrapped by `safeEnabled`, so a throw reads as off.

`buildRegistry` composes the rows from the code: the feed manifest (`agents/src/feeds/manifest.ts`, as `feed:<id>`), the answer engine targets (`agents/src/visibility/targets.ts`), the plugins (`listPlugins` in `agents/src/studio/lists.ts` plus `PLUGIN_META` in the registry), the Listener sources (`agents/src/listener/sources/`: replay and the Linkup types, both internal_test_only) and the insight tools in `agents/src/insights/tools.ts` (searchEvidence, getSignals, getBrief: ok, checked 2026-11-18).

`assertRegistry` stops boot on: a malformed row, a duplicate id, write_external or code_exec risk, a host on the banned list (`BANNED_HOSTS` in `agents/src/feeds/manifest.ts`), ok terms without a date, or an enabled mcp_server.

`agents/tests/registry-coverage.test.ts` reads the source and fails on any `createTool(` id, `SourceAdapter`, engine target or plugin that has no row of the right kind. So a new tool fails CI until it is registered.

### Terms rules

- A new row starts as needs_review (or internal_test_only for a test-only source). Never mark your own row ok.
- `ok` needs a dated terms check and an arch review. **Planned (H24)**: a review lock, a test that pins the ids allowed to hold ok outside the feed manifest, so a self-marked ok fails CI until arch reviews it.
- The visibility stub engine is ok in code today (checked 2026-11-18, dev runs only). **Planned (H24)**: it becomes internal_test_only.
- GSC and GA4 are ok since H24: the founder signed them off himself on 2026-11-18, recorded in the row's note (`PLUGIN_TERMS` in `agents/src/registry/index.ts`) as one line pointing to their conditions in [`terms-conditions.md`](terms-conditions.md) (H32b). Bing and Linkup are internal_test_only since H34a (founder approval 2026-11-19, pre-launch internal use); OpenAI, Anthropic and Perplexity too, and Gemini is blocked (per-provider `terms` in `SPECS`, `agents/src/visibility/target-api.ts`). None is ok before the advisor review. **Planned (H32)**: research's dated terms check, then the founder's sign-off.

### Steps for a new plugin

1. Agents: add the id to `PLUGIN_IDS`, its loader and metadata in `agents/src/studio/lists.ts` (test: `agents/tests/studio-lists.test.ts`), and its row metadata (risk, envNames, hosts, optional price and freshness) in `PLUGIN_META`; `plugins()` in `agents/src/registry/index.ts` sets terms to needs_review for every plugin not in `PLUGIN_TERMS`.
2. Next: add the id to `PLUGIN_IDS` in `src/lib/studio/types.ts` (the two lists must match), its docs entry in `src/lib/studio/plugin-docs.ts`, and a connect page in `content/plugins/` (filename = id), rendered by `src/app/studio/plugins/[id]/page.tsx`.
3. Root tests: `tests/studio-plugin-pages.test.tsx` and `tests/studio-contract.test.ts`.
4. If the plugin reads untrusted text, scan it (`scanForInjection` in `agents/src/brief/injection.ts`) and add the guard entry (section 2, step 5).

For a new agent tool, source adapter or answer engine, the row comes from where it is defined (`agents/src/insights/tools.ts`, `agents/src/listener/sources/`, `agents/src/visibility/targets.ts` and `agents/src/visibility/engines.ts`); the coverage test tells you when one is missing.

## 6. MCP (H23, built: off)

- `@mastra/mcp` 2.10.0 is pinned as a dependency, client only, and imported nowhere in `agents/src/`.
- `buildMastra` sets `server.mcp: { enabled: false }`, and a middleware in `agents/src/mastra/factory.ts` answers 404 on every MCP route: /api/mcp, /api/mcp/*, /api/stored/mcp-clients and /api/stored/mcp-clients/*. Test: `agents/tests/mcp-off.test.ts`. Both stay.
- `assertRegistry` refuses an enabled mcp_server row.
- An MCP **client** is the only allowed shape. Its tool output is untrusted text, so it needs a registry row, a scan and a guard entry like any other untrusted source.
- No MCP server is connected, and no new MCP server is added, without a later founder yes.

## 7. Eval history (H10, built)

Migration `agents/migrations/0037_eval_results.sql` creates `app.eval_results`: id bigserial, eval_id, metric, value, bar_min, bar_max, passed, prompt_fingerprint, model_ids, git_sha, run_env (ci_fixture or live) and at, unique on (eval_id, metric, at). It has no project_id, so it is not in the privacy list. Code: `agents/src/evals/history.ts` and `agents/src/evals/import.ts`.

Migration `agents/migrations/0043_eval_pack_ref.sql` (C6 of ADR #179) adds a required pack_ref, the class pack a result ran under (for example `b2b@1`). Old rows were set to `b2c@1` silently. The unique key is now (eval_id, metric, pack_ref, at), and the trend never compares two packs. A new parser must set `packRef`; see [08-adding-a-class.md](08-adding-a-class.md).

- `npm run eval:import` (`agents/scripts/import-evals.ts`) imports `agents/evals/results/` JSON files into the table. It needs DATABASE_URL, runs no model and is idempotent.
- `npm run eval:trend` (`agents/scripts/eval-trend.ts`) prints the trend and flags bar misses and drops.
- There is no evals page; the trend is an internal CLI. The CI gate stays file-based (`agents/tests/gate`).
- Tests: `agents/tests/eval-history.test.ts` and `agents/tests/eval-history-pg.test.ts`.

The `eval:*` scripts that run a model (for example `eval:live`) are paid and run on AWS, not in tests; with Bedrock blocked they do not run at all.

## 8. Test commands

```bash
(cd agents && npm run typecheck && npm test)    # agents package, fakes only, no network
(cd agents && npx vitest run tests/registry.test.ts)   # one agents test file
(cd agents && npm run gate)                     # the eval gate CI runs on the fixture results
npm run lint && npm test && npm run build       # root: lint, Vitest, Next build
npx vitest run tests/plugin-guide-paths.test.ts # this guide's path check
```

Before handing off, run the tests of every package you touched and update the brick's row in section 8 of [04-build-order.md](04-build-order.md).
