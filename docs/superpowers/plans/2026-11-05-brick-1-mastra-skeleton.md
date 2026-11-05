# Brick 1 plan: Mastra skeleton and Docker stack

Source: `docs/agents-system/04-build-order.md` (brick 1 row), `01-architecture.md` 5, 6.1, 6.3, 6.4.
Decisions used: D1 pgvector:pg17 container, D2 separate server, D3 fixed dev session, D5 Ollama Cloud generator + Gemini judge, D6 PostgresStoreVNext (Postgres only).

## Tasks (TDD: tests first, then code)
1. `agents/` package, pinned Mastra 1.x, own lockfile and `.npmrc` (`legacy-peer-deps`: npm's resolver crashes without it).
2. `config.ts` (fail fast, no values in errors), `models.ts` (tiers, judge on a different provider), `auth.ts` (user header trusted only with the internal token).
3. Hello agent (no tools, `lastMessages: 10`, bounded steps and time), deterministic `answer-shape` scorer, `buildMastra` factory with injected storage and model.
4. Storage: `PostgresStoreVNext`, `disableInit`, tables created only by `npm run db:migrate`.
5. Tracing: `Observability` + `MastraStorageExporter` + `SensitiveDataFilter` (no platform exporter).
6. Mock-model eval in CI (`runEvals` with `gates`, verdict passed/failed); `eval:live` for the one small real-model run.
7. Next gateway: fixed dev session (refused in production), client with timeout, zod-validated route `POST /api/agents/hello`.
8. `compose.yaml`: db, agents-migrate, agents, web, mailpit. CI job for `agents/`.
9. Bedrock embedder type check (`scripts/check-bedrock-embedder.ts`, no AWS call).

## Exit check (from 04)
Stack starts from open-source images plus our two; agent answers through the gateway; thread and trace survive a restart; unit test and an eval pass in CI; slow first call does not break the first request. Evidence is recorded in `04-build-order.md` section 8.
