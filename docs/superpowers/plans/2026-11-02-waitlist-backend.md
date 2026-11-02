# Waitlist Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every valid waitlist submit is saved in Postgres, the person gets a welcome email, and the owner gets a Slack ping. The site runs on AWS at `https://wisentry.us`.

**Architecture:** The dialog calls a Next.js Server Action. The action runs checks in this order: honeypot, Turnstile, rate limit, server-side validation, then a database upsert. The email and the Slack ping run afterwards through `after()`, so their failures never fail the submit. Business logic lives in `src/server/waitlist/`, behind injected dependencies, so it can be unit-tested without AWS. In local dev with no AWS config, an in-memory store and console logging stand in.

**Tech Stack:**
- App: Next.js 16.4 Server Actions, Drizzle ORM (`drizzle-orm/aws-data-api/pg`) with `@aws-sdk/client-rds-data`, `@aws-sdk/client-sesv2`, React Email (`@react-email/components`), `@marsidev/react-turnstile`, `server-only`
- AWS: CDK v2 (TypeScript), with ECS Fargate, ALB, CloudFront, Aurora Serverless v2, SES, Route 53, ACM, ECR and Secrets Manager
- CI: GitHub Actions with OIDC

**Spec:** `docs/superpowers/specs/2026-11-02-waitlist-backend-design.md`

## Global Constraints

- Next.js 16 with `cacheComponents` and `partialPrefetching` stays on. Read `node_modules/next/dist/docs/01-app/02-guides/server-actions.md`, `self-hosting.md` and `03-api-reference/04-functions/after.md` before Tasks 7 and 8.
- Node 22, the same as CI. Do not use Node APIs missing from Node 22.
- Files stay under 500 lines. Never commit secrets or `.env*` files; `.gitignore` already ignores `.env*`.
- `npm run lint && npm test && npm run build` must pass after every task.
- The server reuses `validateWaitlist`, `fieldsFor` and `IDEA_MAX_LENGTH = 5000` from `src/components/landing/waitlist-validation.ts`. Never duplicate the rules.
- Sender: `Wisentry <hello@wisentry.us>`. Reply-To: `yassineghorbel877@gmail.com`.
- Domain: `wisentry.us`, with `www.wisentry.us` redirecting to it. `NEXT_PUBLIC_SITE_URL=https://wisentry.us`.
- AWS region: `us-east-1` for everything, which is also where CloudFront certificates must live. This is the builder's call from the spec.
- Rate limit: 5 submits per IP per 10 minutes, stored in Postgres.
- Duplicate email: update the row and return success. Send a welcome email only if `welcome_sent_at` is null.
- Email copy follows `docs/design-brief.md` voice. No invented stats or claims, and `[PLACEHOLDER: ...]` wherever a fact is unknown. Never use the name "Revnu".
- Never return raw errors or database rows to the client. The action returns only a `JoinResult`.

## Review Focus

1. **Slack mrkdwn injection:** an idea containing `<!channel>` or `<https://evil.example|click me>` must appear as literal text in Slack, never as a mention or link. The test is in Task 4.
2. **Same email, different spelling:** `" Founder@Example.com "` and `founder@example.com` are one row, and only one welcome email goes out. Tests are in Tasks 1 and 7.
3. **Direct POST with a bad payload:** missing fields, wrong types, `mode: "admin"` or a 50,000-character idea return `invalid`, with no database write. Test in Task 7.
4. **Stale client after a deploy:** the Server Action throws "Failed to find Server Action". The dialog must show the failed state and the user can retry; it must not stay stuck on "Joining". Test in Task 8.
5. **Turnstile token missing or expired, or Cloudflare unreachable:** this fails closed with `verify`, and the dialog asks the person to retry. Tests are in Tasks 3 and 8.

---

### Task 0: Commit the existing waitlist UI

The dialog, provider, countries list, validation, shadcn parts and `tests/waitlist.test.tsx` are uncommitted work on this branch. Everything below builds on them.

- [ ] **Step 1:** Run `npm run lint && npm test && npm run build`. Expected: all pass.
- [ ] **Step 2:** Commit the owner's files.

```bash
git add src/app/layout.tsx src/components/landing src/components/shadcn src/lib/track.ts src/lib/waitlist.ts tests
git commit -m "feat: waitlist dialog UI"
```

### Task 1: Submission parsing and shared types

**Files:**
- Create: `src/server/waitlist/submission.ts`
- Modify: `vitest.config.mts` (include `tests/**/*.test.{ts,tsx}`)
- Test: `tests/server/submission.test.ts` (starts with `// @vitest-environment node`)

**Interfaces:**
- Produces:
  ```ts
  export type SignupRow = {
    email: string; mode: WaitlistMode;
    url: string | null; idea: string | null; audience: string | null;
    country: string; model: string | null; stage: string | null;
  };
  export type WaitlistSubmission = WaitlistValues & { turnstileToken: string; company: string }; // `company` = honeypot
  export type JoinFailure = "invalid" | "verify" | "rate_limited" | "error";
  export type JoinResult = { ok: true } | { ok: false; reason: JoinFailure; fieldErrors?: Partial<Record<WaitlistField, string>> };
  export function parseSubmission(input: unknown):
    | { ok: true; row: SignupRow; honeypot: boolean; turnstileToken: string }
    | { ok: false; fieldErrors: Partial<Record<WaitlistField, string>> };
  ```
  This file must not import `server-only`, because the client imports its types.

- [ ] **Step 1: Write the failing tests**

```ts
it("lowercases and trims email", () => {
  const r = parseSubmission({ ...business, email: "  Founder@Example.COM " });
  expect(r.ok && r.row.email).toBe("founder@example.com");
});
it("nulls fields the mode does not show", () => {
  const r = parseSubmission({ ...business, idea: "x".repeat(40), audience: "Parents", model: "Freemium" });
  expect(r.ok && [r.row.idea, r.row.audience, r.row.model]).toEqual([null, null, null]);
});
it("rejects unknown mode, non-string fields and over-long ideas", () => {
  expect(parseSubmission({ ...business, mode: "admin" }).ok).toBe(false);
  expect(parseSubmission({ ...business, email: 42 }).ok).toBe(false);
  expect(parseSubmission({ ...idea, idea: "x".repeat(50_000) }).ok).toBe(false);
  expect(parseSubmission(null).ok).toBe(false);
});
it("flags a filled honeypot", () => {
  const r = parseSubmission({ ...business, company: "Acme" });
  expect(r.ok && r.honeypot).toBe(true);
});
it("rejects a stage or model that is not in the lists, and a country that is not in COUNTRIES", () => { /* one expect per field */ });
```

`business` and `idea` are valid fixtures defined at the top of the file.

- [ ] **Step 2:** Run `npx vitest run tests/server/submission.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `parseSubmission`.** Coerce every non-string field to a failure. Run `validateWaitlist`. Check `stage` against `WAITLIST_STAGES`, `model` against `WAITLIST_MODELS` and `country` against `COUNTRIES`. Build the row from `fieldsFor(mode)`, so fields the mode doesn't show become null.
- [ ] **Step 4:** Run the test. Expected: PASS. Run `npm test` to confirm the existing tests still pass.
- [ ] **Step 5:** Commit: `feat(waitlist): parse and normalise submissions`.

### Task 2: Runtime config

**Files:**
- Create: `src/server/config.ts`
- Test: `tests/server/config.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type WaitlistConfig = {
    db: { resourceArn: string; secretArn: string; database: string };
    ses: { region: string; from: string; replyTo: string };
    slackWebhookUrl: string; turnstileSecret: string; ipHashSalt: string;
  };
  export function readWaitlistConfig(env: NodeJS.ProcessEnv): WaitlistConfig | null;
  ```
- Env names: `DB_CLUSTER_ARN`, `DB_SECRET_ARN`, `DB_NAME`, `AWS_REGION`, `SES_FROM`, `SES_REPLY_TO`, `SLACK_WEBHOOK_URL`, `TURNSTILE_SECRET_KEY`, `IP_HASH_SALT`.

- [ ] **Step 1: Write the failing tests:**
  - All vars set → returns config.
  - None set and `DEPLOY_ENV` unset → returns `null` (dev mode).
  - `DEPLOY_ENV=production` with any var missing → throws, and the error message names the missing variables.
  - A set `SLACK_WEBHOOK_URL` that does not start with `https://hooks.slack.com/` → throws.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement** `readWaitlistConfig`. `DEPLOY_ENV` is the production signal, because `NODE_ENV` is `production` in CI builds too.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(waitlist): runtime config with production guard`.

### Task 3: Turnstile check and client IP

**Files:**
- Create: `src/server/waitlist/turnstile.ts`, `src/server/waitlist/client-ip.ts`
- Test: `tests/server/turnstile.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export async function verifyTurnstile(token: string, ip: string | null, secret: string, fetchImpl?: typeof fetch): Promise<boolean>;
  export function clientIp(headers: Headers): string | null; // from `cloudfront-viewer-address` ("ip:port" or "[v6]:port")
  export function hashIp(ip: string | null, salt: string): string; // sha256 hex of `${salt}:${ip ?? "unknown"}`
  ```

- [ ] **Step 1: Write the failing tests.** Mock `fetch` to cover these cases:
  - `{ success: true }` → `true`.
  - `{ success: false }` → `false`.
  - An empty token → `false`, and `fetch` is never called.
  - `fetch` rejects or returns 500 → `false` (fails closed).
  - A 5-second timeout is applied with `AbortSignal.timeout(5000)`.
  - `clientIp` parses `"203.0.113.9:443"` → `"203.0.113.9"` and `"[2001:db8::1]:443"` → `"2001:db8::1"`, and returns `null` when the header is missing. It ignores `x-forwarded-for`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement.** POST form-encoded `secret`, `response` and `remoteip` to `https://challenges.cloudflare.com/turnstile/v0/siteverify`.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(waitlist): turnstile verification and client ip`.

### Task 4: Slack notifier

**Files:**
- Create: `src/server/waitlist/slack.ts`
- Test: `tests/server/slack.test.ts`

**Interfaces:**
- Consumes: `SignupRow` (Task 1).
- Produces:
  ```ts
  export function slackMessage(row: SignupRow, opts: { inserted: boolean }): { text: string; blocks: unknown[] };
  export async function notifySlack(webhookUrl: string, row: SignupRow, opts: { inserted: boolean }, fetchImpl?: typeof fetch): Promise<void>; // throws on non-2xx
  ```

- [ ] **Step 1: Write the failing tests:**

```ts
it("escapes mrkdwn control characters in user text", () => {
  const msg = JSON.stringify(slackMessage({ ...ideaRow, idea: "hi <!channel> <https://evil.example|click> & co" }, { inserted: true }));
  expect(msg).not.toContain("<!channel>");
  expect(msg).toContain("&lt;!channel&gt;");
  expect(msg).toContain("&amp; co");
});
it("labels new vs updated signups", () => { /* "New signup" vs "Updated signup" in text */ });
it("truncates the idea to 500 characters with an ellipsis", () => {});
it("throws when Slack returns non-2xx", async () => {});
```

- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement.** Escape `&`, `<` and `>`, in that order, in every user field, and use one `section` block with fields. Show the email, mode, country, and stage or model. Show the URL or the idea, the latter truncated.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(waitlist): slack notifier`.

### Task 5: Welcome email

**Files:**
- Create: `src/emails/WelcomeEmail.tsx`, `src/server/waitlist/email.ts`
- Test: `tests/server/email.test.tsx`
- Install: `@react-email/components`, `@aws-sdk/client-sesv2`

**Interfaces:**
- Consumes: `SignupRow`, `WaitlistConfig["ses"]`.
- Produces:
  ```ts
  export function WelcomeEmail(props: { mode: WaitlistMode }): React.ReactElement;
  export async function renderWelcome(mode: WaitlistMode): Promise<{ subject: string; html: string; text: string }>;
  export async function sendWelcome(row: SignupRow, ses: WaitlistConfig["ses"], client?: SESv2Client): Promise<void>;
  ```

- [ ] **Step 1: Write the failing tests:**
  - `renderWelcome("business")` and `renderWelcome("idea")` both have the subject `"You're on the Wisentry waitlist"`.
  - The HTML contains the logo URL `https://wisentry.us/brand/wisentry-logo-azure.png`. Use the PNG because many mail clients block SVG.
  - Neither HTML nor text contains `$` or `Revnu`.
  - Each mode gets its own one-line next-step sentence.
  - `sendWelcome` calls `SendEmailCommand` with `FromEmailAddress: "Wisentry <hello@wisentry.us>"`, `ReplyToAddresses: ["yassineghorbel877@gmail.com"]`, `Destination.ToAddresses: [row.email]` and both HTML and text bodies (use a mocked client).
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement.** Brand colours come from `docs/design-brief.md`, as inline styles. The copy is three short paragraphs: what they signed up for, that Wisentry will email them when agents open, and that they can reply to this email. Use a `[PLACEHOLDER: launch timing]` rather than a date.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(waitlist): welcome email via SES`.

### Task 6: Database schema and stores

**Files:**
- Create: `src/server/db/schema.ts`, `src/server/db/store.ts`, `src/server/db/memory-store.ts`, `drizzle.config.ts`, `drizzle/0000_waitlist.sql` (generated)
- Modify: `package.json` scripts: `"db:generate": "drizzle-kit generate"`, `"db:migrate": "drizzle-kit migrate"`
- Test: `tests/server/memory-store.test.ts`
- Install: `drizzle-orm`, `@aws-sdk/client-rds-data`, `server-only`; dev: `drizzle-kit`

**Interfaces:**
- Produces:
  ```ts
  export interface WaitlistStore {
    countRecentAttempts(ipHash: string, since: Date): Promise<number>;
    recordAttempt(ipHash: string): Promise<void>;
    upsertSignup(row: SignupRow): Promise<{ id: string; inserted: boolean; welcomeSentAt: Date | null }>;
    markWelcomeSent(id: string): Promise<void>;
    markTeamNotified(id: string): Promise<void>;
  }
  export function createDataApiStore(db: WaitlistConfig["db"], region: string): WaitlistStore; // store.ts
  export function createMemoryStore(): WaitlistStore;                                        // memory-store.ts
  ```
- Tables:
  - `waitlist_signups`: the columns from the spec's Data section, with `email` unique.
  - `waitlist_attempts`: `id` bigserial, `ip_hash` text, `created_at` timestamptz default now(), plus an index on `(ip_hash, created_at)`.

- [ ] **Step 1: Write the failing memory-store tests.** These define the behaviour both stores must match:
  - First upsert → `inserted: true`.
  - A second upsert with the same email → `inserted: false`, the same `id`, and the fields updated.
  - After `markWelcomeSent`, the next upsert returns a non-null `welcomeSentAt`.
  - `countRecentAttempts` only counts attempts after `since`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement** both stores. The Data API upsert is one `INSERT ... ON CONFLICT (email) DO UPDATE SET ..., updated_at = now() RETURNING id, (xmax = 0) AS inserted, welcome_sent_at`. `store.ts` imports `server-only`.
- [ ] **Step 4:** Run `npm run db:generate`. Expected: `drizzle/0000_*.sql` creates both tables. Rename it to `0000_waitlist.sql` if drizzle-kit allows; otherwise keep the generated name.
- [ ] **Step 5:** Run the tests and `npm run build`. Expected: PASS.
- [ ] **Step 6:** Commit: `feat(waitlist): signup tables and stores`.

### Task 7: The join service

**Files:**
- Create: `src/server/waitlist/service.ts`
- Test: `tests/server/service.test.ts`

**Interfaces:**
- Consumes: Tasks 1–6.
- Produces:
  ```ts
  export type JoinDeps = {
    store: WaitlistStore;
    verifyTurnstile(token: string, ip: string | null): Promise<boolean>;
    sendWelcome(row: SignupRow): Promise<void>;
    notifyTeam(row: SignupRow, opts: { inserted: boolean }): Promise<void>;
    defer(task: () => Promise<void>): void; // `after` in production; runs inline in tests
    ipHash(ip: string | null): string;
    now(): Date;
    log(event: string, detail?: Record<string, unknown>): void; // never logs email or idea text
  };
  export const RATE_LIMIT = { max: 5, windowMs: 10 * 60 * 1000 };
  export async function joinWaitlist(input: unknown, ctx: { ip: string | null }, deps: JoinDeps): Promise<JoinResult>;
  ```
- Order: parse → honeypot (return `{ ok: true }` and write nothing) → Turnstile (`verify`) → count, then record attempt (`rate_limited` once the count reaches `max`) → upsert (`error` if it throws) → `defer` the email (only if `welcomeSentAt` is null, then `markWelcomeSent`) and `defer` the Slack ping (then `markTeamNotified`). Each deferred task catches and logs its own error.

- [ ] **Step 1: Write the failing tests.** Use the memory store and fake deps.
  - A valid submit → `{ ok: true }`, one row, the welcome is sent once and Slack is pinged once.
  - The honeypot is filled → `{ ok: true }`, no row, and nothing is sent.
  - Turnstile returns false → `{ ok: false, reason: "verify" }`, no row.
  - A 6th submit from the same IP within 10 minutes → `rate_limited`, but one submit at 10 min + 1 ms later is allowed (use the `now()` fake).
  - A payload with `mode: "admin"` or a 50,000-character idea → `invalid` with `fieldErrors`, no row and no attempt recorded.
  - Two submits as `" A@B.co "` and `"a@b.co"` → one row and one welcome; Slack is called twice (new, then updated).
  - `sendWelcome` throws → still `{ ok: true }`, `welcome_sent_at` stays null, and the error is logged.
  - `notifyTeam` throws → still `{ ok: true }`.
  - `upsertSignup` throws → `{ ok: false, reason: "error" }`, and no email or ping is sent.
  - Across all tests, `log` is never called with the email or the idea text.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement** `joinWaitlist`.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(waitlist): join service`.

### Task 8: Server Action, dialog wiring, Turnstile widget and CSP

**Files:**
- Create: `src/app/actions/waitlist.ts` (`"use server"`)
- Modify: `src/lib/waitlist.ts`, `src/components/landing/WaitlistDialog.tsx`, `next.config.ts`, `tests/waitlist.test.tsx`
- Install: `@marsidev/react-turnstile`

**Interfaces:**
- Consumes: `joinWaitlist`, `JoinDeps`, `readWaitlistConfig`, the stores, `verifyTurnstile`, `clientIp`, `hashIp`, `sendWelcome` and `notifySlack`.
- Produces:
  - `export async function joinWaitlistAction(input: WaitlistSubmission): Promise<JoinResult>` in `actions/waitlist.ts`. It builds the deps from `readWaitlistConfig(process.env)`. With `null` (dev mode): memory store, Turnstile always passes, and the email and Slack go to `console.info`. In production, `defer` is `after` from `next/server`.
  - `submitWaitlist(values: WaitlistSubmission): Promise<JoinResult>` in `src/lib/waitlist.ts`. It calls the action and turns a thrown error into `{ ok: false, reason: "error" }`.

- [ ] **Step 1: Write the failing dialog tests** in `tests/waitlist.test.tsx`. Use `vi.mock("@/lib/waitlist")`, and mock `@marsidev/react-turnstile` with a component that calls `onSuccess("test-token")`.
  - A valid idea-mode submit calls `submitWaitlist` with `turnstileToken: "test-token"` and `company: ""`, then shows the done state.
  - `{ ok: false, reason: "rate_limited" }` → shows "Too many tries. Please wait a few minutes and try again."
  - `{ ok: false, reason: "verify" }` → shows "We could not confirm you are human. Please try again."
  - A rejected promise (stale deploy) → shows "Something went wrong. Please try again in a moment.", and the submit button is enabled again.
  - `{ ok: false, reason: "invalid", fieldErrors: { email: "..." } }` → shows the error under the email field.
  - The honeypot input has `name="company"`, `tabIndex={-1}`, `autoComplete="off"` and `aria-hidden`, and it sits in a visually hidden wrapper.
- [ ] **Step 2:** Run `npx vitest run tests/waitlist.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the action, the client wrapper and the dialog changes.
  - Render the Turnstile widget (`options={{ size: "invisible" }}`) only when `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is set. Reset it after each failed submit.
  - Map each `reason` to its message, as in the tests.
  - In `next.config.ts`:
    - add `https://challenges.cloudflare.com` to the CSP `script-src`, and add `frame-src https://challenges.cloudflare.com`.
    - add `experimental.serverActions.allowedOrigins: ["wisentry.us", "www.wisentry.us"]`, following the server-actions.md example.
- [ ] **Step 4:** Run `npm run lint && npm test && npm run build`. Expected: PASS.
- [ ] **Step 5:** Manual check: `npm run dev`, submit the form, see the done state and a `console.info` line for the email and the Slack ping in the terminal.
- [ ] **Step 6:** Commit: `feat(waitlist): wire dialog to server action`.

### Task 9: Production container

**Files:**
- Create: `Dockerfile`, `.dockerignore`
- Modify: `next.config.ts` (`output: "standalone"`), `src/lib/seo.ts` (the guard also fires when `DEPLOY_ENV === "production"`)

- [ ] **Step 1:** Change the `seo.ts` guard so it throws when `NEXT_PUBLIC_SITE_URL` is missing and either `VERCEL_ENV` or `DEPLOY_ENV` is `production`. Add that case to the existing SEO test, if there is one; otherwise add it to `tests/server/config.test.ts`. Run it: FAIL, then PASS.
- [ ] **Step 2: Write the Dockerfile.**
  - Multi-stage `node:22-alpine`. Build args: `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `NEXT_PUBLIC_BOOK_DEMO_URL`, `DEPLOY_ENV=production`.
  - The runner copies `.next/standalone`, `.next/static`, `public` and `content`, and runs as a non-root user.
  - `ENV HOSTNAME=0.0.0.0 PORT=3000`, `CMD ["node", "server.js"]`.
  - `.dockerignore` excludes `node_modules`, `.next`, `.git`, `.env*`, `infra`, `tests` and `docs`.
- [ ] **Step 3: Verify.** Run `docker build --build-arg NEXT_PUBLIC_SITE_URL=https://wisentry.us -t wisentry . && docker run --rm -p 3000:3000 wisentry`. Then `curl -sI localhost:3000/` and `curl -sI localhost:3000/guides`. Expected: both 200, with a `content-security-policy` header. A build without `NEXT_PUBLIC_SITE_URL` fails.
- [ ] **Step 4:** Commit: `build: standalone docker image`.

### Task 10: AWS infrastructure (CDK)

**Files:**
- Create: `infra/` as its own package (`package.json`, `tsconfig.json`, `cdk.json`, `bin/wisentry.ts`, `lib/*.ts`, `test/*.test.ts` using `aws-cdk-lib/assertions` and Vitest).
- Modify: root `tsconfig.json` and `eslint.config.mjs` to exclude `infra`.

**Stacks** (all in `us-east-1`; account from `CDK_DEFAULT_ACCOUNT`):
- **DnsStack:** a `wisentry.us` hosted zone. It outputs the 4 nameservers for Namecheap.
- **DataStack:**
  - a VPC with 2 AZs and no NAT gateway. Tasks run in public subnets with public IPs, which saves the NAT cost. This is a builder's call.
  - Aurora Serverless v2 Postgres with `serverlessV2MinCapacity: 0`, max 2, `enableDataApi: true`, deletion protection, retained on delete, and the database `wisentry`.
- **EmailStack:** an SES `EmailIdentity` for `wisentry.us`, using `Identity.publicHostedZone(zone)` so DKIM records come automatically. It adds a DMARC TXT record `v=DMARC1; p=none; rua=mailto:yassineghorbel877@gmail.com` and a custom MAIL FROM `mail.wisentry.us`.
- **AppStack:**
  - **ECR repo** that keeps the last 20 images.
  - **Fargate service:** 0.5 vCPU / 1 GB, desired count 1.
  - **ALB:**
    - HTTPS listener with an ACM certificate for `origin.wisentry.us`.
    - Its security group allows only the CloudFront origin-facing prefix list (`com.amazonaws.global.cloudfront.origin-facing`).
  - **CloudFront:**
    - Default behaviour: all methods, the `UseOriginCacheControlHeadersQueryStrings` cache policy, and an origin request policy forwarding all viewer headers except Host plus `CloudFront-Viewer-Address`.
    - `/_next/static/*` uses `CachingOptimized`.
    - An ACM certificate for `wisentry.us` and `www.wisentry.us`.
    - A CloudFront Function redirects `www` to the apex with a 301.
  - **DNS:** Route 53 alias A/AAAA records for the apex and `www`, plus an `origin` record pointing to the ALB.
  - **Task role:**
    - `rds-data:ExecuteStatement` and `BatchExecuteStatement` on the cluster.
    - `secretsmanager:GetSecretValue` on the database secret.
    - `ses:SendEmail` on the identity.
  - **Task env:** the variable names from Task 2. Secrets come from Secrets Manager entries the owner creates: `wisentry/slack-webhook`, `wisentry/turnstile-secret`, `wisentry/ip-hash-salt` and `wisentry/server-actions-key` (sets `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`).
- **CiStack:** a GitHub OIDC provider, plus a role trusted only by `repo:Wisentry/wisentry-app:ref:refs/heads/main`. It may push to that ECR repo, register task definitions, update that ECS service, and pass the task and execution roles.

- [ ] **Step 1: Write the failing assertion tests:**
  - The Aurora cluster has `ServerlessV2ScalingConfiguration.MinCapacity: 0` and `EnableHttpEndpoint: true`.
  - The ALB security group has no `0.0.0.0/0` ingress.
  - The OIDC role's trust condition `token.actions.githubusercontent.com:sub` equals `repo:Wisentry/wisentry-app:ref:refs/heads/main`.
  - The task role has no `*` resource on `rds-data`, `ses` or `secretsmanager` actions.
  - The distribution aliases are exactly `wisentry.us` and `www.wisentry.us`.
- [ ] **Step 2:** Run `cd infra && npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** the stacks.
- [ ] **Step 4:** Run `cd infra && npm test && npx cdk synth`. Expected: PASS, with synth succeeding. Then run root `npm run lint && npm test && npm run build`. Expected: PASS, and `infra` is not linted or tested by the root.
- [ ] **Step 5:** Commit: `infra: CDK stacks for wisentry.us`.

### Task 11: Deploy workflow and runbook

**Files:**
- Create: `.github/workflows/deploy.yml`, `docs/runbook-aws.md`

- [ ] **Step 1: Write `deploy.yml`.**
  - It runs on push to `main` with `workflow_dispatch` too, and is `concurrency`-limited to one deploy at a time.
  - Permissions: `id-token: write` and `contents: read`.
  - Steps:
    1. Run lint, test and build (the same as CI).
    2. `aws-actions/configure-aws-credentials` with the CiStack role ARN from repository variable `AWS_DEPLOY_ROLE_ARN`.
    3. Run `docker build` with build args from repository variables, tag the image with `${{ github.sha }}`, and push it to ECR.
    4. Render and deploy the task definition with `amazon-ecs-render-task-definition` and `amazon-ecs-deploy-task-definition`, with `wait-for-service-stability: true`.
  - It stores no AWS keys anywhere.
- [ ] **Step 2: Verify.** Run `npx --yes action-validator .github/workflows/deploy.yml`, or use `actionlint` if installed. Expected: no errors.
- [ ] **Step 3: Write `docs/runbook-aws.md`:**
  - first-time setup: the order of `cdk deploy`, creating the 4 secrets, the Namecheap nameservers, requesting SES production access, `npm run db:migrate` with the Data API, the Slack webhook, the Turnstile site and the GitHub variables.
  - deploy, rollback (redeploy the previous task-definition revision), and how to view and export signups (RDS Query Editor SQL).
  - retrying a failed welcome email: rows with `welcome_sent_at IS NULL`.
  - a monthly cost check.
- [ ] **Step 4:** Commit: `ci: deploy to ECS and AWS runbook`.

### Task 12: Launch check (owner and builder together)

Follow `docs/runbook-aws.md` from start to finish on the real account.

- [ ] **Step 1:** `dig NS wisentry.us +short` returns the Route 53 nameservers.
- [ ] **Step 2:** `curl -sI https://www.wisentry.us` returns 301 to `https://wisentry.us/`, and `https://wisentry.us` returns 200.
- [ ] **Step 3:** Submit the live form with the owner's own address. Within a minute:
  - the row is in `waitlist_signups`, with both `*_at` columns set.
  - the welcome email is in the inbox, not spam, and passes SPF, DKIM and DMARC in "Show original".
  - the Slack message is in the channel.
- [ ] **Step 4:** Submit the same email again. The row updates, there's no second email, and Slack shows "Updated signup".
- [ ] **Step 5:** Send 6 rapid submits and confirm the last one shows the "Too many tries" message.
