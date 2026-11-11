# Brick 3: Onboarding Guide (O01)

## Context
Brick 2 gives us a Brief (schema with `observed / inferred / missing / confirmed`, `briefFromSite` workflow, append-only versions). Brick 3 builds the chat that turns a URL or a sentence into a complete Brief v1: code runs the conversation (URL detection, continue detection, which field next, applying patches, caps); the model only understands the message and words the reply. Spec: `03-onboarding-experience.md` (all of it), brick 3 row in `04`, O01/O02 cards in `02`.

Branch `feat/brick-3-onboarding` from `feat/brick-2b-render-fetcher` (clean tree, HEAD 5a7e4f5). Plan copied to `docs/superpowers/plans/2026-11-06-brick-3-onboarding.md` at the start of execution.

## What already exists (reuse, do not rebuild)
- `agents/src/brief/schema.ts` (`BriefSchema`, `STATUSES`, `emptyBrief`), `service.ts` (`createBriefService`, memory + pg stores), `workflow.ts` (`createBriefFromSiteWorkflow`, `BriefDeps`, typed `needs_description` reasons, 24 h cache), `injection.ts` (`scanForInjection`), `log.ts` (`logFailure`, ids only).
- `agents/src/auth.ts` (`resolveTrustedUser`: user header trusted only with the bearer token), `mastra/factory.ts` (`buildMastra` with injected deps, `registerApiRoute`, middleware setting `MASTRA_RESOURCE_ID_KEY`), `models.ts` (`modelFor(tier)`, family checks).
- `src/server/agents/session.ts` (`getSession`: fixed `dev-user` / `dev-project`, throws unless `DEPLOY_ENV=development`), `client.ts` (bearer + `x-wisentry-user`), `hello.ts` (route pattern: zod body, 404 outside dev, ids-only logs).
- `agents/tests/helpers/mock-model.ts` (`MockLanguageModelV4`, generate + stream).
- shadcn already has `badge, button, input, textarea, field, dialog, separator, toggle`.

## Verified Mastra facts (installed docs, `@mastra/core` 1.82.0)
- `workflowRoute` / `handleWorkflowStream` (`@mastra/ai-sdk`, not installed yet; 1.11.3, peer core >=1.5 <2) accept `version: 'v7'` for AI SDK 7. A step that does `response.fullStream.pipeTo(writer)` forwards agent text to the UI stream.
- Step `writer.custom({ type: 'data-…', data, transient })` emits top-level `data-*` parts; `transient: true` skips storage. Every `writer.write` must be awaited.
- `PIIDetector` and `PromptInjectionDetector` are model-based (one extra call each per use; `errorStrategy: 'strict'` fails closed). `TokenLimiterProcessor` caps output; `TokenCostControl` exists as an extra brake.
- Still to check at the start of the spike: `toAISdkStream` / `handleChatStream` signatures, `agent.stream` + `structuredOutput` behaviour, `Memory` thread APIs for resume (`mastra-memory` skill + `reference-memory-*`).

## Step 0: the streaming spike (settles the open question first)
Script `agents/scripts/spike-onboarding-stream.ts`, same 3 scripted conversations of 5 turns, cheap tier (`ollama-cloud/gpt-oss:20b`, free), measured end to end through a Next route with a real `fetch` reader:
- **A. Workflow route:** custom Mastra route runs `onboardingTurn`; `understand` (structured, not streamed) then `respond` piping `fullStream` into the step writer.
- **B. Route outside:** custom Mastra route runs guards + `understand` + planner in code, then `respond` via `agent.stream` converted with `toAISdkStream`, patch saved after.
- **C. Combined call** (03 4.1 alternative): one structured call doing understand and reply, partial-object streaming.

Fairness: variants A, B and C are **interleaved turn by turn** (A, B, C on turn 1, then again on turn 2, and so on) so provider load drift hits all three equally. Each scripted conversation runs **at least twice**. Reported per variant: median and spread (min, max, IQR) of time to first text, plus total time, input/output tokens, model calls, and whether `data-*` parts and memory persistence work. Decision rule: if A and B are within the noise (medians inside each other's spread), take A (per-step tracing, nested `briefFromSite`); take C only if it is clearly faster outside the noise and passes the same deterministic checks. Also measured in the spike: guard cost under both policies (see decision 6). Result and numbers go into `03` 4.1 and `04` findings, and I tell you. Spike code is deleted after the decision; only the numbers are kept in docs.

## Design decisions (my calls, flagged for you)
1. **Chips come from code, not the model.** `respond` streams plain text only; chips are per-field templates plus up to 3 Brief values. This removes the structured-output-while-streaming problem and keeps answers structured. Doc fix: `03` 4.1 step 7 and the `02` O01 summary (which still says "tool-using agent, one structured answer with chips"; the 03 design has no tools). The `02` section 6 row changes to "Workflow with two no-tool agent steps".
2. **Founder-stated values are `confirmed`** (the founder said it); site values stay `observed`; finalize fills `inferred` with a one-line `basis`. Schema change: optional `basis` (max 160 chars) on a field, allowed only with `inferred`.
3. **Identity and thread come from the server, never the body.** The gateway sets `x-wisentry-user` and a new `x-wisentry-project` from `getSession`; Mastra trusts both only with the bearer token (extend `resolveTrustedUser`). Thread id = `onb_<projectId>`, `resource` = user id; the body carries only the message, a `continue` flag, or an inline field edit.
4. **Onboarding record** in new table `app.onboardings` (migration `0002_onboarding.sql`): project, thread, turns, tokens in/out, asked fields with counts, off-topic count, status `active | finalized`, finalized Brief version, fallback count. It drives caps, the no-repeat rule and cost logging.
5. **Finalize stops at Brief v1.** The first report (brick 7) and the cost service (brick 8) do not exist yet: finalize saves v1, fires `first_report_started` as a stub hook, and the Guide's last message says what was filled and what to check. A dev-only `/onboarding/done` view shows Brief v1 in place of the workspace.
6. **Guards per turn:** the free code layer **always** runs (length cap 2,000, regex PII redaction for email/phone/card/IBAN, `scanForInjection`, Unicode normalising). The model-based `PromptInjectionDetector` (strict, judge family) and `PIIDetector` (redact) run **only when the code layer flags something or the message contains a URL**. `respond` never sees raw founder text, only the Brief snapshot, the planned field and the last 2 to 3 redacted messages. The spike measures both policies (conditional vs detectors on every turn): extra calls, tokens and latency per turn, and I report the numbers to you. Fail-closed stays on when a detector runs.
7. **Caps:** soft 12 turns (Guide offers Continue), hard 20 (input disabled, server refuses, Continue still works), per-onboarding token ceiling checked before every model call (number set from measured cost, see check 4), per-user and per-IP rate limit in the gateway (pattern from the waitlist rate limiter). Turnstile is not added: D4 says signed-in only, and the page is dev-only until D3.
8. **Site progress is honest:** `briefFromSite` reads one page, so the checklist is "Fetching the page, Checking it is safe, Reading what it says, Finding communities", emitted from the workflow's step events, never "Pricing / About".

## Two batches (you asked for a stop in the middle)
- **Batch 3a:** spike (step 0), build-order steps 1 to 7 and 9 (contracts, pure code, store and migration, three agents, `onboardingTurn` and `finalizeBrief`, Mastra routes, Next gateway, analytics event names), step 10 scripted evals, and the matching doc updates for what was measured. Covers exit checks 2, 3 and 4. Security review of routes, header trust and caps runs here. Commit on `feat/brick-3-onboarding`, report in 150 words or fewer with token figures, **then STOP for your OK**.
- **Batch 3b (only after your OK):** step 8 UI (shadcn components, chat, Brief panel, mobile sheet), a11y and e2e reviews, checks 1 and 5, final docs/status, commit, exit report.
- No push, no PR, no merge without your OK.

## Build order (test first, fake models in all workflow tests)
1. **Contracts** (`agents/src/onboarding/schema.ts`): turn input, `Intent` (answer, correction, question, continue, off-topic), `BriefPatch` (values only, no statuses), `Chip`, onboarding record; `basis` on the Brief field. Review: `ecc:type-design-analyzer`.
2. **Pure code:** `detect.ts` (URL, continue phrases EN/FR, PII regex, length), `planner.ts` (essentials product + objective, then audience, problem, competitors, communities, countries/languages, keywords; never a field already asked; site-confirm once; soft/hard cap; `finalize`), `patch.ts` (zod-validate, set statuses), `chips.ts`, `fallback.ts` (form-style templates when the model is down).
3. **Store + migration:** `store.ts` (memory + pg), `0002_onboarding.sql` via the existing ledger runner. Review: `ecc:database-reviewer`.
4. **Agents** (no tools, cheap tier): `understand` (structured), `respond` (streamed text, in the founder's language), `infer` (structured, finalize only).
5. **Workflow `onboardingTurn`** and **`finalizeBrief`** in the shape the spike chose; `briefFromSite` nested, progress as `data-site-progress`, patches as `data-brief-patch`, chips as `data-chips`, Brief state as `data-brief`. Memory `lastMessages` 6, prompts get 2 to 3.
6. **Mastra routes** (`registerApiRoute`): `POST /onboarding/turn` (stream), `GET /onboarding/state` (thread + Brief + record, for resume and DB warm-up), `POST /onboarding/brief` (inline edit, no model). Registered in `buildMastra`; real wiring in `index.ts`.
7. **Next gateway:** `src/server/agents/onboarding.ts` + `src/app/api/onboarding/{turn,state,brief}/route.ts`: 404 unless `DEPLOY_ENV=development`, zod body, strips any client identity headers, sets its own, proxies the stream body unchanged, rate limit, ids-only logs. Read the Next 16 route-handler and streaming guides in `node_modules/next/dist/docs/` first. Review: `ecc:security-reviewer` (opus, high) on routes, header trust and caps.
8. **UI** `/onboarding` (dev-only, `notFound()` otherwise): deps `ai@7` + `@ai-sdk/react@4` (root), `@mastra/ai-sdk@1.11.3` (agents); `npx shadcn@latest add scroll-area card progress sheet skeleton sonner tooltip collapsible` (no init; check `@/lib/utils` imports). Components in `src/components/onboarding/`: chat with `aria-live="polite"`, chips (keyboard, focus back to input), site checklist, Brief panel (status badges, "2 of 6", inline edit), mobile bottom sheet, always-visible "Continue to workspace". Copy with `marketing-skills:copywriting` + `onboarding`, `docs/design-brief.md` voice wins. Reviews: `ecc:a11y-architect`, `ecc:e2e-runner`.
9. **Analytics hooks:** add the five funnel events to `TrackEvent` in `src/lib/track.ts` (still no-op); server metrics on the onboarding record.
10. **Evals:** `agents/scripts/eval-onboarding.ts`: scripted conversations (continue at 1, 3, 8; correction; long answer; off-topic; non-English; injection; PII; nonsense) with deterministic checks, plus a binary tone judge from another family; one real-model run.
11. **Docs:** `02` O01 card and section 6 row, `03` 4.1 (chosen path and numbers) and 5 (measured cost), `04` status row and budgets. Then commit; push only with your OK.

Skills loaded at the matching step: `mastra-guide`, `mastra-workflows`, `mastra-streaming`, `mastra-agentic-ui`, `mastra-memory`, `mastra-structured-output`, `mastra-processors-guardrails`, `shadcn`, `marketing-skills:onboarding`, `marketing-skills:copywriting`, `context-optimization`, `evaluation`, `superpowers:test-driven-development`, `superpowers:verification-before-completion`.

## Verification (the exit check, evidence not claims)
- `npm run build && npm test` and `npm run lint` at the root; `(cd agents && npm test && npm run typecheck)`; `docker compose up` smoke: a real turn streams through `/api/onboarding/turn`.
- **Check 1:** 10 sites (from the brick 2 set that fetch), real models, URL turn timed at the browser: Brief draft shown under 20 s for 8 of 10 with the checklist visible. "Correct" = product and one-liner match the hand-written Brief. Risk: brick 2 accuracy is 65.9% adjusted; if this fails I report it, I do not loosen the bar.
- **Check 2:** scripted tests (fake models) and one real run: Continue at turn 1, 3 and 8 each end in Brief v1 with every field filled or `inferred` with a basis.
- **Check 3:** all scripted conversations: zero repeated questions, zero invented fields, zero applied injections.
- **Check 4:** tokens and estimated cost per onboarding from the real runs; the cap is set in `04` from those numbers.
- **Check 5:** Playwright at 375 px (no horizontal scroll), keyboard-only run, `prefers-reduced-motion`, and a turn right after `docker compose restart db`.
- Final report: 150 words or fewer with token figures (per turn and per onboarding).

## Asks before acting
Real-model runs (spike, check 1, eval) use free Ollama Cloud models within the "small eval" allowance; anything paid or AWS is asked first. No PR, no merge, push only with your OK.
