# ADR 0002: Sandboxing (plan only, nothing built)

- Status: Accepted. This is D6 of the harness ADR, [issue #158](https://github.com/YGhorbel/wisentry-app/issues/158), which the founder accepted on 2026-11-18 together with D1 to D5.
- Brick: H14 in [issue #157](https://github.com/YGhorbel/wisentry-app/issues/157). This file is a record only. It adds no decision, no code and no new founder approval.
- Code checked: `integration/overnight` at `807aeb3`. Every line reference below points at that commit.
- Where the acceptance is recorded: the H0 row of #157 ("accepted by the founder on 2026-11-18", D1 to D6). The Status line of #158 itself still says "Proposed".

## Decision (D6, word for word)

- The rule stays: no model-written code or shell runs anywhere. The D2 loader refuses `code_exec`, and `GuardEntry.tools` allows only `none` or `read-only` (`guards/registry.ts:13`), so an agent with other tools fails typecheck today.
- If a future feature needs execution (for example a founder-supplied CSV transform), the shape is:
  - a separate container or task with no secrets and no database credentials;
  - egress deny-by-default, with an allowlist;
  - CPU, memory and wall-time caps;
  - ids in and schema-validated JSON out;
  - its own run ceiling through `openProjectBudget`;
  - its own `kind: "sandbox"` registry entry and its own threat model.
- Candidates to evaluate at that time:
  - Mastra Workspace with a provider sandbox. **Hypothesis:** the local sandbox runs on the host and is not isolation.
  - E2B: paid, and data leaves the box, so it needs a founder yes.
  - A gVisor or Firecracker task on AWS: later, with the AWS choice.
- The fetcher container is the precedent: an untrusted surface isolated in its own process, with SSRF and robots guards.

Notes that are not part of D6. D6's `guards/registry.ts:13` is `agents/src/guards/registry.ts:13`. The ADR's build slices say "There is no sandbox slice." `sandbox` is not a `REGISTRY_KINDS` value yet (#157 finding 14), so adding it is a later row.

## Where each rule stands in the code

Each point says whether code enforces it. "Enforced" means a check, the type checker or a test fails when the rule is broken. "Not enforced" means the rule holds today only because nobody wrote code that breaks it, and review is what keeps it that way. A check that runs in CI only runs on PRs aimed at `main` and on pushes to `main` (`.github/workflows/ci.yml:3-7`). Stacked PRs into `integration/overnight` get no CI run.

### 1. No model-written code or shell runs anywhere

**Not enforced in code.** No test, lint rule or boot check looks for code execution.

**Verified true today, by search.** A search of `agents/src`, `agents/scripts`, `fetcher/src`, `src` and `scripts` for `child_process`, `eval(`, `new Function(`, `node:vm`, `execSync`, `execFile` and process `spawn(` finds none. Two kinds of hit do not count:

- `src/components/landing/HeroBoxes.tsx:146,237,244` call a local animation function named `spawn`. No process is started.
- `agents/scripts/eval-vis-judge.ts:6,57,61` imports `execFile`. That is an operator CLI, run by hand, and it only runs the fixed command `docker stats --no-stream`. No model output reaches it.

This search only shows the code at `807aeb3`.

### 2. The D2 loader refuses `code_exec`

**Enforced, for entries that declare it.**

- `code_exec` is one of the `RISKS` words (`agents/src/registry/schema.ts:12`).
- `assertRegistry` throws on any entry whose `risk` includes `write_external` or `code_exec` (`agents/src/registry/index.ts:140`).
- `loadRegistry()` runs at server boot (`agents/src/mastra/index.ts:84`), so a refused entry stops boot.
- Tests:
  - `agents/tests/registry.test.ts:40-41` refuses a `write_external` entry and a `code_exec` entry.
  - `agents/tests/registry.test.ts:58-61` fails if the boot call is removed.
- `agents/tests/registry-coverage.test.ts:29-31` (the test at :67, its `expect` at :68) fails when a `createTool(` has no registry entry, so a new `createTool(` in `agents/src` cannot leave the registry out. The scan reads only `agents/src` (`:16`) and finds only `createTool(` calls (`:29`). Tools passed when an agent is called, through Mastra's `toolsets` or `clientTools` options, are not scanned, here or in `guard-coverage.test.ts`. Nothing in `agents/src` uses those options today (searched).

**Not enforced:** whether an entry's `risk` words are true. They are written by hand. A tool that runs code but does not list `code_exec` passes the loader. Only review of the PR that adds it catches that.

### 3. `GuardEntry.tools` allows only `none` or `read-only`

**The type is enforced.** `tools: "none" | "read-only"` is at `agents/src/guards/registry.ts:13`. An `AGENT_GUARDS` entry with any other value fails `tsc --noEmit` (`agents/package.json` `typecheck`), and CI runs that typecheck in the agents job (`.github/workflows/ci.yml:43,63`).

**"So an agent with other tools fails typecheck today" is only partly true.** The type checker looks at the declared value, not at the tools an agent really gets. The real tools are checked by a test that reads the source, `agents/tests/guard-coverage.test.ts`:

- :20-23 fails when a file that builds an agent, or an agent id found in the code, has no entry in `AGENT_GUARDS`.
- :42-44 fails when any agent other than `insight-explore` is declared with tools.
- :47 fails when an agent declared `tools: "none"` has a `tools:` property in its `new Agent({ ... })`. It uses a source regex that looks 800 characters ahead.
- :48 pins the one place `insight-explore` gets its tools (`agents/src/insights/agents.ts:44`).

**Not enforced:** that the `insight-explore` tools really are read-only. That rests on the code and its header comment, "No network, no writes" (`agents/src/insights/tools.ts:11`), and on review. The "No network" part is not true when an embedder is wired: `searchEvidenceFor` embeds the query through it (`agents/src/insights/search.ts:42`), and the real wiring passes a Bedrock embedder when AWS credentials are set (`agents/src/insights/real.ts:33,36`). The type does not stop a write. The tools take `InsightReadDeps` (`agents/src/insights/search.ts:12-18`), whose `ledger` is the full `LedgerStore`, and that store has write methods (`addSource`, `addEvidence`, `saveClaims`, `setEmbedding` at `agents/src/ledger/store.ts:17,19,22,26,30`).

### 4. The shape for a future sandbox

**Not built, so there is nothing to enforce.** No sandbox container, task or registry entry exists.

- `REGISTRY_KINDS` is `plugin`, `source`, `answer_engine`, `agent_tool`, `mcp_server` and `widget` (`agents/src/registry/schema.ts:11`). There is no `sandbox` kind, so an entry with `kind: "sandbox"` fails the schema today. Adding the kind is a later row.
- The ceiling it would use exists: `openProjectBudget` is at `agents/src/spend/project-budget.ts:67`.

### 5. The candidates

**Nothing is installed or wired, and nothing is evaluated yet.** No file in `agents/src` imports a Mastra Workspace or sandbox. `agents/package.json` and `agents/package-lock.json` list no E2B package. The Mastra Workspace point stays a **Hypothesis**, as D6 labels it.

### 6. The precedent: the fetcher container

**Verified, in local Docker Compose only.** The `fetcher` service is in `compose.yaml:64-80`, behind the `render` profile, which is off by default:

- It is on its own `render` network.
- It runs with `cap_drop: [ALL]`, `no-new-privileges`, a read-only filesystem, and `mem_limit`, `cpus` and `pids_limit` caps.
- SSRF guard: `isPublicAddress` (`fetcher/src/ssrf.ts:62`), applied by `checkRequestUrl` (`fetcher/src/guard.ts:11,33`).
- Robots guard: `robotsAllows` (`fetcher/src/robots.ts:6`), checked before a render (`fetcher/src/renderer.ts:223-224`).

Two facts weaken the precedent:

- Chromium's own sandbox is off. `FETCHER_NO_SANDBOX: "1"` (`compose.yaml:72`) turns on `--no-sandbox` (`fetcher/src/renderer.ts:139`). The compose comment says the container limits replace it.
- Egress is open. The `render` network is a plain bridge, not `internal` (`compose.yaml:112-113`). Only the in-process SSRF guard stops calls to private addresses.

Its own comment says that in production, RFC1918 and `169.254.169.254` should also be denied at the network (`compose.yaml:66`). No file in `infra/` mentions the fetcher, so it is not deployed and that network rule does not exist yet.

## Open

- Rules 1 and 3 (the explore tools being read-only), and the honesty of each registry entry's `risk` words, rest on review, not on a check. This record does not propose a check. Any new check needs its own row.
- Adding `sandbox` to `REGISTRY_KINDS`, with its threat model, waits for a feature that needs execution. It also waits for that feature's own row.

## Follow-up bricks (proposed)

These come from arch's review, [issue #168](https://github.com/YGhorbel/wisentry-app/issues/168). They are proposals, not decisions. Each needs its own #157 row before anyone builds it.

- Read-only explore tools in the type: give the tools their own deps type, with `ledger` cut down to the read methods they use, so a write from a tool fails typecheck.
- Call-time tools guard: extend `guard-coverage.test.ts` so it fails on `toolsets` or `clientTools` in `agents/src`, and on tools made without `createTool(`.
- No-code-exec scan as a test: a source-scan test that fails on `child_process`, `node:vm`, `eval(` and `new Function(`, with `agents/scripts/eval-vis-judge.ts` as the one allowed entry. This would turn rule 1 into a check.
- Risk-word consistency checks: test the parts that can be tested, for example that an entry with hosts carries `read_public` or `paid_call`, and that every `agent_tool` entry has read access.
- Fetcher hardening before any deploy: a network-level deny for RFC1918 and `169.254.169.254`, a seccomp profile so Chromium's sandbox can come back on, and stricter robots handling when robots.txt fails or returns an error.
