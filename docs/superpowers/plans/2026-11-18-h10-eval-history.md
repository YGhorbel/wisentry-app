# H10 Eval history and trend: plan

Spec: the H10 row of the queue 5 harness list, with one founder decision on top: results live in a table, `app.eval_results`, not in a jsonl file. No model, no network, no database in tests.

## Shape (revised to ADR #158 D4, 2026-11-18)

- Migration `agents/migrations/0037_eval_results.sql`: the D4 table exactly (`eval_id`, `metric`, `value`, `bar_min`, `bar_max`, `passed`, `prompt_fingerprint`, `model_ids text[]`, `git_sha`, `run_env` in `ci_fixture` or `live`, `at`), plus a unique index on `(eval_id, metric, at)` for the upsert. 0035 and 0036 are kept for H1 to H3; `migrate.ts` applies files in name order and accepts the gap. No `project_id`, so `privacy/tables.ts` does not change.
- `agents/src/evals/history.ts`: zod `EvalResultInputSchema`, `computePassed`, `EvalResultStore` (`upsert`, `list`), `memoryEvalResultStore()`, `pgEvalResultStore(pool)`, `recordEvalResult(store, input)` (validates, computes `passed`, upserts), pure `trend(results, opts)`.
- `trend()`: series by `(eval_id, metric, run_env)`, ordered by `at` then id. `bar_miss` when not passed; `drop` when worse than the previous point by more than `tolerance`. Direction from the bars: bar_min only is higher-better, bar_max only is lower-better, otherwise no drop.
- `agents/src/evals/step-q-seed.ts`: reads `evals/results/step-q-report.json` (counts in its `note`) with fixed patterns; bars from 04 items 101 and 121; run_env `live`, git_sha null.
- `agents/src/evals/import.ts` and `agents/scripts/import-evals.ts` (`npm run eval:import`, by hand, needs `DATABASE_URL`): upsert `evals/results/*.json`, one parser per eval id (the file stem).
- `agents/scripts/eval-trend.ts` (`npm run eval:trend`): prints only; without `DATABASE_URL` it reads the results dir into memory.
- Out of scope: `GET /studio/evals` (founder question). The CI gate stays file-based.

## Steps (test-first)

1. Tests for the schema, `recordEvalResult` and the memory store, then the code.
2. Tests for `trend()` on fixture history (bar miss, drop, both directions, tolerance, tie order), then the code.
3. SQL-text tests for the pg store with a fake pool, plus a migration check, then the migration and the store.
4. Seed tests against a fixture note and the real report file, then the parser.
5. CLI tests with injected deps, then the script.
6. Import module and `import-evals` CLI tests, then the code.
7. Status row H10 in `04-build-order.md`.
