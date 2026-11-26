# H22: spend in Studio Settings > Usage

Goal: show today's (UTC) spend for the current project in Studio Settings > Usage, dev only, read from the spend store. No new page or sidebar item (07-adding-a-plugin.md section 4).

## Steps (test first)
1. Agents: `readSpendUsage` in `agents/src/spend/usage.ts`. Reads the store (day spend for the project and in total, the day limit and today's raise, the project's month spend) and the open `day_cap` cap item of today from the inbox. Returns numbers and ids only, plus a state: `ok`, `project_cap` (raise or wait) or `total_cap` (wait only, also when the project cap is clamped to the total). Tests: `agents/tests/spend-usage.test.ts` on the memory stores.
2. Agents: `GET /studio/usage` in `agents/src/studio/routes.ts`, registered only when usage deps are given; wired in `agents/src/mastra/index.ts`. Same trusted identity as the other Studio routes; errors answer 503 with no detail.
3. Web: the Studio gateway passes `GET /api/studio/usage`, validated against a strict `SpendUsageSchema` (`src/lib/studio/usage.ts`). Tests: `tests/studio-gateway.test.ts`.
4. Web: `SpendUsage` in Settings > Usage: spent vs project day cap, spent vs total day cap, today's raise, this month, the static per-run ceilings, the cap state in plain words. Raise and wait answer the open cap item through the existing `POST /api/inbox/:id/decide`. With no cap item, the state is shown without buttons. A failed load shows an empty state, never a number. Tests: `tests/studio-settings-usage.test.tsx`.
