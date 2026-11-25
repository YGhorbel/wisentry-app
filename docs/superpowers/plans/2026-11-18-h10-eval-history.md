# H10 Eval history and trend: plan

Spec: the H10 row of the queue 5 harness list, with one founder decision on top: results live in a table, `app.eval_results`, not in a jsonl file. No model, no network, no database in tests.

## Shape

- Migration `agents/migrations/0035_eval_results.sql`: `id bigserial`, `run_at`, `metric`, `value`, `better` (`higher` or `lower`, so a bar and a drop have a direction), `bar` (nullable), `model_ids` (jsonb, role to model id), `prompt_lock_hash` (64 hex), `created_at`. `UNIQUE (metric, run_at)` so a re-imported seed adds nothing. No `project_id`: eval runs belong to no project, so `privacy/tables.ts` does not change. Checks keep free text out (metric and model id patterns, lengths).
- `agents/src/evals/history.ts`: zod `EvalResultInputSchema`, `EvalResultStore` (`append`, `list`), `memoryEvalResultStore()`, `pgEvalResultStore(pool)`, `recordEvalResult(store, input)` (validates, then appends), pure `trend(results, opts)`.
- `trend()`: groups by metric, orders by `runAt` then id, and gives each point `delta` against the previous run of the same metric and flags `bar_miss` (worse side of the bar) and `drop` (worse than the previous run by more than `tolerance`, default 0).
- `agents/src/evals/step-q-seed.ts`: reads `evals/results/step-q-report.json` (counts in its `note`) into result inputs with fixed patterns; bars cited from 04 items 101, 104 and 121. A metric whose pattern does not match is skipped and counted.
- `agents/scripts/eval-trend.ts`: `main(argv, env, deps)`; `--seed <file>` imports, `--metric <name>` filters; prints metric, numbers and flags only. Without `DATABASE_URL` it uses the memory store and says nothing is saved.

## Steps (test-first)

1. Tests for the schema, `recordEvalResult` and the memory store, then the code.
2. Tests for `trend()` on fixture history (bar miss, drop, both directions, tolerance, tie order), then the code.
3. SQL-text tests for the pg store with a fake pool, plus a migration check, then the migration and the store.
4. Seed tests against a fixture note and the real report file, then the parser.
5. CLI tests with injected deps, then the script.
6. Status row H10 in `04-build-order.md`.
