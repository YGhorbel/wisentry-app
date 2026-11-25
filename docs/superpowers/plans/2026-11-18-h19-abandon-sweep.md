# H19 abandon sweep for app.runs

**Goal:** a run whose process died stops blocking the project delete. Rows stuck in `running` with no progress for longer than a threshold become `abandoned`, with an end time, the stop reason `abandoned_no_heartbeat` and their spend hold released.

**Why a migration:** `app.runs` has no progress time. `started_at` alone is wrong after an inbox resume (a run suspended for days is resumed, then would be swept at once). `0038_runs_heartbeat.sql` adds a nullable `heartbeat_at`, set by start (= started_at), resume and putSteps. Progress is `coalesce(heartbeat_at, started_at)`.

**Steps (test first each):**
1. `tests/harness-abandon.test.ts`: env parse (default 30 min, bad values throw), sweep on the memory stores (stale vs fresh vs resumed vs suspended, other statuses untouched, hold release, idempotent, two sweeps at once take disjoint rows), the boot timer (first pass at once, then on the interval, no overlap, failures logged as counts).
2. `RunSweepStore.abandonStale` in `harness/store.ts`, `store-memory.ts` and `store-pg.ts`. The pg one is one conditional `UPDATE ... WHERE status = 'running'` over a `FOR UPDATE SKIP LOCKED` subquery, so two instances never claim the same row.
3. `harness/abandon.ts`: `abandonAfterMsFromEnv` (zod, `RUN_ABANDON_AFTER_MINUTES`, 5 to 1440, default 30), `sweepAbandoned`, `startAbandonSweeper`. Spend: only `SpendStore.release` is called, for the run id and the module run id. No spend file changes.
4. `reasons.ts`: add the `abandoned_no_heartbeat` stop id.
5. Boot wiring in `mastra/index.ts`; env validated before the server starts.
6. pg tests (skipped without DATABASE_URL): the sweep on Postgres, two sweeps at once, hold release, and project delete refused before and allowed after the sweep.
7. 04 status row for H19; separate commit for the H15 row wording.
