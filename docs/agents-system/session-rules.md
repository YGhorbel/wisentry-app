# Session rules for building the agentic system

Standing rules for every build session. When a rule here and a design doc disagree, fix the doc in the same commit and tell the founder. Written 2026-11-05 from the founder's launch brief.

## Where things are
- Design: `docs/agents-system/01` to `04`. Status of each brick: the table in `04-build-order.md` section 8.
- One branch per brick: `feat/brick-<n>-<name>`, started from the previous brick's branch. Commit per brick, push the branch, **no PR unless asked**. Exception (founder decision 2026-11-17): in the agent team session (`scripts/team/start.sh`, `docs/runbook-team.md`), the `qa` agent pushes `feat/*` branches, opens stacked PRs in the fork, watches CI and merges them with merge commits without asking.
- Research material, read only on demand: `/home/yassinegprd/wisentry/docs/agents/` and `/home/yassinegprd/wisentry/research/g1-runs/`.

## Decisions already made (do not reopen)
- Open-source Mastra only: no Mastra Platform/Cloud, no Enterprise-licence features, no alpha or beta features (Knowledge, harness workers). `mastra dev` Studio is for development only.
- Mastra is a separate server in `agents/`. Next never calls a model.
- Before production everything runs from open-source Docker images (`pgvector/pgvector:pg17`, Mailpit, our Node 22 images). AWS services are chosen later. No local models.
- **Full AWS (2026-11-11, replaces the Ollama Cloud rule):** every model call, tier, judge, Verifier and embedder, goes through Amazon Bedrock (`bedrock/<model id>`); any other provider stops the server at boot (`assertBedrockOnly`). Evals and paid runs execute on AWS, not on the founder's PC. The judge and the injection detector use a different **model family** than the generator; roles are in `agents/src/models.ts`. The four answer engines of the visibility runs stay on their direct APIs.
- Our own cost service is authoritative for spend; Mastra's `TokenCostControl` is an extra brake.
- Rule R5: never scrape Reddit, X or any platform that restricts it, even for tests. Validate with replay fixtures first. Scrapling is optional and only if an eval shows JS-heavy sites failing.
- shadcn is set up (base-nova): do not re-run `shadcn init`; follow `docs/stack.md`.
- Next 16 / React 19 have breaking changes: read the relevant guide in `node_modules/next/dist/docs/` first.
- Brand and copy: `docs/design-brief.md`. No prices, no invented stats, unknown facts get `[PLACEHOLDER: ...]`.
- Open on purpose: D3 (auth). D12 is decided (Cohere Embed v4, 1024, `04-build-order.md` section 11). Use a fixed dev session; ask only if a brick truly needs it.
- Privacy: logs must never contain emails or idea text. Traces store message text today, so tests and evals use only synthetic or public data until the brick 8 decision.

## Working method for every brick
1. Read only that brick's row in 04, the agent card and sections it cites in 02, and 03 for brick 3.
2. If the docs already specify the behaviour, go straight to `superpowers:writing-plans` (plans in `docs/superpowers/plans/`); brainstorm only the gaps.
3. Build test first (`superpowers:test-driven-development`). Fake agents in workflow tests; real models only in the small eval run.
4. Before writing Mastra code, load the matching Mastra skill and verify each API against `agents/node_modules/@mastra/*/dist/docs/` (the skills can be stale). Route with `mastra-guide`.
5. Context decisions per agent use the context-engineering skills (map: `02-agent-design.md` section 11). One change per eval run.
6. Finish with `superpowers:verification-before-completion`: `npm run build && npm test` at the root, the `agents/` tests, `docker compose up` smoke test, and the brick's exit check. Evidence, not claims.
7. Update the status in 04, commit per brick, push the branch.

## Models and effort
- Main session: Opus plans, Sonnet executes (`/model opusplan`), `/effort medium`. Never switch models yourself; remind the founder when a switch is due. No Fable models. No agent teams.
- Subagent `model` and `effort` may be set per call: low for lookups, medium for building and review, high only for design decisions.

| Job | Subagent | Model | Effort |
|---|---|---|---|
| Codebase search and lookups | Explore | haiku | low |
| Mastra/library API lookups | ecc:docs-lookup | haiku | low |
| Plan research | Plan | sonnet | medium |
| Tests first, then code | ecc:tdd-guide or general-purpose with a precise brief | sonnet | medium |
| Fixing a failing build | ecc:build-error-resolver | haiku, then sonnet | low |
| SQL, migrations, pgvector | ecc:database-reviewer | sonnet | medium |
| zod contracts and Brief/Claim types | ecc:type-design-analyzer | sonnet | medium |
| Review after each brick | ecc:typescript-reviewer, ecc:code-reviewer | sonnet | medium |
| Injection, privacy, secrets (bricks 2, 3, 8) | ecc:security-reviewer | opus | high |
| Swallowed errors in workflows | ecc:silent-failure-hunter | sonnet | medium |
| Eval design and judge bias | ecc:mle-reviewer | sonnet | medium |
| UI accessibility and browser tests (bricks 3, 7) | ecc:a11y-architect, ecc:e2e-runner | sonnet | medium |
| Doc and status updates | ecc:doc-updater | haiku | low |

Do not use: claude-flow swarm, hive-mind, consensus, flow-nexus, sublinear or sparc coordinator agents, or the OpenDesign agents (designer, builder, reviewer). Parallel writers only on different files, each with `isolation: worktree`; three or fewer at once.

## Token rules
- Prefer CLI tools (`gh`, `docker`, `aws`, `git`) over MCP servers.
- Delegate verbose work (test runs, doc fetching, log reading) to subagents with a specific brief (paths, exact task, output format) and a 200-word summary limit. Never "look around".
- Use plan mode before implementing. Do not re-read files just edited.
- Keep a stable prefix for prompt caching: do not change CLAUDE.md, tools or the model mid-brick.
- Skill clutter: project overrides live in `.claude/settings.local.json` (gitignored). `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1` is suggested.
- Between bricks: `/rename`, then `/clear`, and continue from the 04 status table. Use `/compact Focus on test output, decisions and file paths` when a brick runs long.

## Safety and approvals
- Ask before: real model or embedding spend beyond the small eval, any AWS call, installing global tools, pushing to main, opening a PR, deleting anything, any push. In the agent team session, pushes of `feat/*` branches, PRs and merges in the fork are the exception above; everything else on this list still needs the founder's yes, asked in Telegram.
- Keys live in a gitignored `.env`; `.env.example` lists names only. Never print key values.
- If a doc is wrong or a Mastra API differs from it, fix the doc in the same commit and say so.
- Smoke tests and evals use throwaway project and user ids (for example `smoke-<random>`, `eval-<scenario>`) and never delete or overwrite existing rows, in any database. If a cleanup is needed, ask the founder first and name the rows.
- Never commit secrets. Fetch only public pages, throttled, with `robots.txt` obeyed.
