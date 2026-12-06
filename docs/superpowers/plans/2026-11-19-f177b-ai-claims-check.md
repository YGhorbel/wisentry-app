# F177b: AI claims check (#177 item 2)

Goal: label what AI answer engines say about the brand (the stored, judged visibility answers) against the founder's facts: matches, contradicts or can't tell, with the prompt, the engine, the cited URLs and "via the API" for API answers. Parity with Peec and Profound (#182 K8, P5), so no copy claims it is unique. Every class (P5).

Limits: no new model prompt or agent (the prompt lock, P08, needs a live eval and Bedrock is blocked), no new Studio widget (`STUDIO_SHOWABLE` unchanged), no migration, no new table.

## Facts
- The founder's facts are the latest Brief: `confirmed` fields (origin founder) and `observed` fields (origin site, the page quote). `inferred` and `missing` fields are never facts.
- Plus ledger evidence whose source URL is on a brand domain (origin site).
- A separate facts sheet (#177 open question) is not built: it needs the brick 8c privacy review.

## Steps (test first)
1. Agents: `checkAiClaims` in `agents/src/visibility/claims-check.ts`. Pure. A claim is the brand mention quote of an ok, judged answer (same judge version, a mention verdict). Facts are picked by word overlap (top 5). A `ClaimsJudge` is injected; with none every claim is `unverified` (`not_checked`). Guards: no related facts, a foreign fact id, a verdict with no fact ids, a throw and a call budget all give `unverified`. Rows carry no ids. Tests: `agents/tests/visibility-claims.test.ts`.
2. Agents: `GET /visibility/claims` in `agents/src/visibility/claims-route.ts`, the same trusted identity and strict query as the other visibility reads; 503 with no detail on failure; logs carry counts only. Wired in `agents/src/mastra/index.ts` with the ledger and no judge (no spend on a GET). Tests: `agents/tests/visibility-claims-route.test.ts`.
3. Web: `src/lib/studio/claims.ts` (strict schema, label copy, "via the API", labelled sample) and the gateway segment `claims` in `src/server/agents/studio.ts`. Tests: `tests/studio-claims.test.ts`, `tests/studio-gateway.test.ts`.
4. Web: page `/studio/claims` (noindex) with the list, linked from the Studio sidebar. Sample data when not in development. Tests: `tests/studio-claims-page.test.tsx`.

## Open
- A contradiction judge prompt (live eval, prompt lock update), blocked by Bedrock.
- The facts sheet and its 8c privacy review.
- A real `ai-claims` widget in the Studio panel (needs a 4th showable widget).
