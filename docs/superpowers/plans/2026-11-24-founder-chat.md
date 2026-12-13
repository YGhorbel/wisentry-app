# Founder chat mode: plan (2026-11-24)

Founders ask questions in a chat. The agent answers only from evidence, says plainly what it cannot do, and turns a missing capability into a request to the team. This plan is the build list agreed in the founder session of 2026-11-23/24, with the approach for each step taken from research report [#260](https://github.com/YGhorbel/wisentry-app/issues/260) (sources, stars, licences and dates are there; this file keeps only the decisions).

Status: plan only. Step 1's guard test is built (see below). Nothing else is built, nothing was spent, no package was added.

## Rules that shape every step

- **Build on what we have, add almost nothing.** Studio on `integration/overnight` already has `ChatThread`, `Composer`, `AnswerStates`, `EvidenceChip`, `ClaimLabel`, `GapsPage`; onboarding already uses `useChat` (`ai` 7, `@ai-sdk/react` 4). Every new package needs a founder yes (table at the end).
- **Next never calls a model.** The gateway proxies to Mastra, dev session only until sign-in (D3).
- **Read-only tools only, no code execution** (ADR 0002, registry refuses `code_exec`). Never add a way to send data out: private data plus untrusted content plus an exfiltration path is the "lethal trifecta".
- **No user text in logs or counters.** Ask text never leaves the chat (open question 3).
- **Providers stay `internal_test_only`** until the advisor review; Bedrock is blocked (Error 002), so live runs use the free chains.

## Build order

| # | Step | Approach | References to copy from (do not install) | Needs a founder yes |
|---|---|---|---|---|
| 1 | Land `integration/overnight` on `main` | Freeze the branch; guard test against new duplicate migration prefixes (built: `agents/tests/migration-prefixes.test.ts`, allowlists the shipped `0040_*` and `0046_*` pairs, which must not be renamed because `schema_migrations` keys on the full filename); run the pg tests on a fresh pgvector DB both from zero and from main's schema; one PR into `main`, merge commit. Fork `main` does not deploy (`AWS_DEPLOY_ROLE_ARN` unset). | git-town, aviator-co/av, ejoffe/spr: bottom-up merge forward, `git range-diff` before each merge | Syncing to the org repo deploys the whole batch to wisentry.us: never sync without the founder's yes; no extra smoke check (Q5) |
| 2 | Real-Postgres contract tests | One shared contract suite per store, run against the memory fake and the pg store; pg half in CI on a `pgvector/pgvector:pg17` service container (about 20 `*-pg.test.ts` are skipped in CI today) | testcontainers-node (fallback only); avoid pg-mem (no pgvector, no advisory locks) and PGlite for lock tests | Approved (Q1 yes, 2026-11-24) |
| 3 | Capability-miss counter | `app.capability_misses`: `project_id`, UTC `day`, `group`, `closest_widget_id`, `reason`, `n`; upsert `n + 1`; no text, no hash of the text, no user id; listed in `privacy/tables.ts`; 90-day sweep; cross-project views only for buckets of 5 or more projects | Langfuse client-side masking idea (we already have `mastra/redact-spans.ts`) | No |
| 4 | Chat shell | Extend our `useChat` shell: tool parts as cards, approval card from `approval-requested`, errors from `output-error`. `@mastra/ai-sdk` 1.11.3 `handleChatStream({ version: 'v7' })` already resumes Mastra approvals from `useChat`. Plain text plus claim chips first | vercel/ai-elements (Tool, Confirmation, Sources, Message markup; it is on ai 6), vercel/chatbot (persistence patterns, not its beta auth). Not assistant-ui (own runtime, `assistant-cloud` dependency, 0.x), not CopilotKit (second protocol) | Only if answers render streamed markdown (`streamdown`) |
| 5 | Honest-gap answers | Structured answer: `claims[]` each with ledger `evidenceIds[]`; the Verifier drops unsupported claims and puts a typed gap (`not_known_yet`, topic id) in their place; UI shows `EvidenceChip`, a "What we don't know yet" block and an "Ask the team" button per gap; abstain before writing when retrieval returns fewer than k rows above `MATCH_SIM 0.75`. Track coverage next to accuracy | Papers: abstention survey (arXiv 2407.18418), ALCE citation precision/recall (2305.14627), MiniCheck (2404.10774). HHEM-2.1-Open and MiniCheck-Flan-T5 are possible pre-filters later (parked: not checked in transformers.js) | No |
| 6 | Ask-first v1 router | Three stages: H26 keyword map, then nearest neighbour over labelled example asks (same embedder as step 10), then a cheap model with AI SDK `Output.choice` over showable widget ids plus `none`; `none` writes a capability miss. Eval: 50 frozen labelled asks plus 2 paraphrases each (robustness only), exact match with Wilson 95% interval, confusion by group, `none` precision/recall, stage-hit rates, dollars per ask; fakes in CI. The model stage runs on the cheap chain: gpt-oss-20b and gpt-oss-120b on Groq, then `lfm-3-1.7b:free` on OpenRouter last (OpenRouter `:free` is 50 requests a day). The model that writes the paraphrase asks should be another family than the router ([#262](https://github.com/YGhorbel/wisentry-app/issues/262)). Avoid Mastra `Classifier` and AI SDK `experimental_decide` | aurelio-labs/semantic-router (the "route = example utterances + threshold" idea) | Live eval run (spend, providers) |
| 7 | "Ask the team to add this" | Mastra tool `request_capability` with `requireApproval: true`; on approval it writes an inbox item with a new gate `capability_request` (ids and enums), unique on `(project_id, toolCallId)` so a replayed approval cannot write twice; it never carries the ask text, ids and enums only (Q3). Needs pg storage for suspended runs | LangGraph interrupts: copy the idempotency rule only, do not adopt it | Given: `@mastra/*` 1.84 bump for `agent.recoverResume()`, with lockstep bumps checked (Q2) |
| 8 | Chat agent | Registry-selected read-only tools only; tool output inside delimiters and treated as data; Mastra `PromptInjectionDetector` with `errorStrategy: 'strict'` (`warn` fails open) on the user message and on page text; every answer through the Verifier; MCP stays off (H23) and its annotations are untrusted if it is ever turned on | ethz-spylab/agentdojo (attack strings for fixtures), CaMeL and the "Design Patterns for Securing LLM Agents" paper (plan-then-execute, context minimisation) | No |
| 9 | Founder memory | Read-only `app.decision_log` tool (ids, enums, dates; D5), Mastra `Memory` with `lastMessages` for the thread only, working memory `readOnly: true` if profile context is needed. No observational memory or semantic recall over founder text in v1 (model-written summaries of founder text through free providers) | Graphiti's valid-from/valid-to idea; not mem0, graphiti or letta (second store or runtime) | No |
| 10 | Models while Bedrock is blocked | Pick by hallucination rate, not size (Vectara board 2026-10-22: gpt-oss-120b 14.2%, gemma-4-26b-a4b 5.2%, qwen3-8b 4.8%; our groundedness 0.433 vs 0.848). Free map from arch [#262](https://github.com/YGhorbel/wisentry-app/issues/262) ("Role-to-family map"). Router: the cheap chain (gpt-oss on Groq, `lfm-3-1.7b:free` last), never the Verifier's Qwen id. Writer (mid and insight): Gemma 4 only, with development or synthetic data only. Verifier: `groq/qwen/qwen3.8-27b` alone; if it fails the Verifier evals, the fallback is gpt-oss-120b then gpt-oss-20b on Groq, with Qwen moving to cheap. Qwen3 8B and 14B are not free (#262). Embedder: Qwen3-Embedding-0.6B (Apache-2.0, up to 1024 dims, ONNX on our transformers.js), a new embed space. gpt-oss for cheap structured steps only. Which roles must be independent families, and what to re-run: see #262 | vectara/hallucination-leaderboard; do not rank tool use on BFCL v4 (rated flawed) | New embed space |
| 11 | Sign-in, then deploy | Keep the D3 magic link on `feat/d3-signin`, security review before any real user, Mastra `mapUserToResourceId` to `projects.owner_user_id`, ownership checked in every Server Function and route (not only `proxy.ts`); avoid `unauthorized()` (experimental) and Mastra FGA (Enterprise); Better Auth only if projects get several members; then brick 8 privacy, then step Z | better-auth (only if needed) | Already decided: deploy last |
| 12 | Self-host (SageMaker) | Only if hosted open-weights APIs fail the advisor review and the founder approves quota and spend. Then: inference components with `MinInstanceCount: 0`, a vLLM container, and a hard TTL delete (Budgets actions cannot stop an endpoint). Cold starts take minutes, so chat cannot rely on a cold endpoint. GPU quotas in us-east-1 are 0 today (checked 2026-11-23) | vllm-project/vllm, sgl-project/sglang; avoid TGI (archived) and litellm (second cost authority) | Quota request, AWS change, spend |

## Open questions (founder answers, 2026-11-24)

1. Founder: may CI get a pgvector service so the pg tests run on every PR? **Yes:** a `pgvector/pgvector:pg17` service in CI.
2. Founder: bump `@mastra/*` to 1.84 for `recoverResume`? **Yes**, with the lockstep bumps of the other `@mastra/*` packages checked.
3. Founder: does "Ask the team" carry the ask text only with explicit consent, or never? **No, never:** ids and enums only.
4. arch: which roles must be independent model families if Gemma writes and Qwen verifies? **Answered** in [#262](https://github.com/YGhorbel/wisentry-app/issues/262).
5. Founder: smoke check of the live site before `main` is synced to the org repo? **No** extra smoke check, but never sync to the org repo without the founder's yes.

Also answered: Gemma may write with development or synthetic data only.

## Packages that may be proposed (each needs a founder yes)

| Package | Version | Licence | Only if |
|---|---|---|---|
| `@mastra/core` (from 1.83.0) | 1.84.0 | Apache-2.0 outside `ee/` | Step 7 crash-safe approvals; lockstep bumps of other `@mastra/*` not verified |
| `@testcontainers/postgresql` (agents dev) | 12.2.2 | MIT | The CI service container is refused |
| `streamdown` | 2.8.0 | Apache-2.0 | Answers render streamed markdown |
| `better-auth` | 1.7.27 | MIT | D3 is replaced for multi-member projects |
| `onnx-community/Qwen3-Embedding-0.6B-ONNX` weights | n/a | Apache-2.0 | Step 10 open embedder |

## Not verified (from #260)

SageMaker and Groq prices, the FACTS and BFCL live tables, the DeepSeek licence, arctic-embed-l dimensions, whether MiniCheck or HHEM run in transformers.js, whether 1.84 needs lockstep bumps, AWS billing lag, and the GPU-fit sizes (arithmetic only).
