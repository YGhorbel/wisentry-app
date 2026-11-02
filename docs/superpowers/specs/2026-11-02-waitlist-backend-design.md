# Waitlist backend design

Date: 2026-11-02. Status: complete, awaiting owner approval.

## Why

The waitlist dialog (`src/components/landing/WaitlistDialog.tsx`) looks finished, but nothing is saved. `submitWaitlist` in `src/lib/waitlist.ts` waits 600 ms and resolves. Signups are lost.

On every submit, both sides should hear about it:

- **The person** gets a welcome email confirming they are on the list.
- **The Wisentry team** gets an instant ping with the signup details.

Signups are also early data for the agents: country, stage, business model and the idea text describe the B2C founders Wisentry will serve. Keep them in a form that is easy to query later.

## Goals

1. Every valid submit is stored durably, once per email.
2. The person gets a branded welcome email from the Wisentry domain within a minute.
3. The team gets a ping in a Slack channel with the key fields within seconds.
4. Bots and floods do not pollute the list.
5. Everything runs on AWS, so the existing AWS credits cover it.

## Non-goals

- User accounts, login, or a dashboard to view signups. The database console or an export is enough for now.
- Generating reports from the submitted URL. That is the later agent product.
- Marketing email sequences or newsletters.
- Analytics. `src/lib/track.ts` stays a no-op.

## Anti-goals (failure even if it "works")

- Telling the person "you're on the list" when the signup was not saved.
- Losing a signup because the email or the team ping failed.
- Leaking signup data: secrets in the repo, data in URLs, a public database, or verbose error messages.
- Adding a CAPTCHA that real people have to solve.
- Choosing a stack that the credits do not cover. Supabase is dropped for this reason.

## Constraints

- Next.js 16 / React 19 with `cacheComponents` and `partialPrefetching` enabled (`next.config.ts`). Read `node_modules/next/dist/docs/` before writing Server Actions or route handlers.
- The domain is registered at Namecheap.
- Hosting and services: AWS, paid by credits.
- Repo rules: files under 500 lines, validate input at the server boundary, never commit secrets or `.env` files, `npm run build && npm test` must pass, and CI runs lint, test and build.
- A production CSP header exists (commit 5984d47). Turnstile and any new origins must be added to it.
- Field rules already exist in `src/components/landing/waitlist-validation.ts` (`validateWaitlist`, `fieldsFor`, `IDEA_MAX_LENGTH = 5000`). The server must reuse them, not copy them.

## Decided

| Piece | Choice |
|---|---|
| Domain DNS | Keep the registration at Namecheap. Point its nameservers to a **Route 53** hosted zone. |
| Hosting | A Docker image (`output: "standalone"`) on **ECS Fargate**, behind an **Application Load Balancer** with **CloudFront** in front. A GitHub Actions job builds the image, pushes it to **ECR** and deploys on every push to `main`. TLS comes from **ACM**. Amplify Hosting was ruled out: see "Why not Amplify". |
| Database | **Aurora Serverless v2, PostgreSQL**, with scale to zero enabled. |
| Welcome email | **Amazon SES**, sending from the Wisentry domain, with DKIM, SPF and DMARC set in Route 53. Templates built with **React Email**. |
| Team ping | **Slack incoming webhook** posting to a dedicated channel (for example `#waitlist`), which the owner creates. |
| Spam | Hidden honeypot field, **Cloudflare Turnstile** (invisible mode), and a per-IP rate limit. |
| Server entry point | A **Next.js Server Action** called by `submitWaitlist`. There is no separate backend service. |

## Why not Amplify

Checked 2026-11-02 against the AWS docs ([Amplify support for Next.js](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-amplify-support.html)):

- The docs say Amplify supports Next.js 12 through 15. Next.js 16 is not mentioned.
- They list "Next.js streaming" and On-Demand ISR as unsupported. `cacheComponents` (Partial Prerendering) streams the dynamic parts of each page, so this app would likely break or lose its caching there.

A plain Node container runs `next start` exactly like local development, so every Next 16 feature works. Revisit Amplify only if AWS documents Next 16 and streaming support.

## How a submit flows

1. The browser runs the existing `validateWaitlist`. If that passes, it calls `submitWaitlist(values)` with the Turnstile token and the honeypot value.
2. The Server Action:
   - rejects the submit if the honeypot is filled. It still returns success so bots learn nothing.
   - verifies the Turnstile token with Cloudflare.
   - checks the rate limit for the client IP.
   - re-runs `validateWaitlist` on the server and rejects invalid data.
   - inserts the signup into Postgres. **This is the only step that decides success.**
3. After the row is saved, the action sends the welcome email (SES) and the team ping (webhook). A failure in either is logged and does not fail the submit.
4. The dialog shows "done" only if step 2 succeeded. Otherwise it shows the existing "failed" state.

## Data

One table, `waitlist_signups`:

| Column | Notes |
|---|---|
| `id` | uuid, primary key |
| `email` | lowercased and trimmed, **unique** |
| `mode` | `business` or `idea` |
| `url`, `idea`, `audience`, `country`, `model`, `stage` | as in `WaitlistValues`; nullable when the mode does not show the field |
| `created_at`, `updated_at` | timestamps |
| `welcome_sent_at`, `team_notified_at` | nullable; set when each side effect succeeds, so failures can be found and retried |

## Secrets and config

All values come from environment variables, set on the ECS task definition (secrets from Secrets Manager). None are committed. Add any public key to `.env.example`, if that file exists:

- the database cluster ARN and secret ARN (for the Data API), read through the task IAM role
- the SES sender address, Reply-To address and region
- the Slack webhook URL
- `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and the Turnstile secret key

## Setup steps outside the code (one-time)

1. Create a Route 53 hosted zone for the domain, then switch the Namecheap nameservers to it.
2. Verify the domain in SES and add the DKIM records. **Request SES production access early.** Until it is approved, SES only sends to verified addresses. Approval usually takes about a day.
3. Create the Aurora Serverless v2 cluster with scale to zero, and create the table.
4. Create the ECR repo, ECS Fargate service, ALB, CloudFront distribution and ACM certificate, then add the GitHub Actions deploy job (using OIDC, so no AWS keys are stored in GitHub).
5. Create the Turnstile site, the Slack channel, and a Slack incoming webhook for it.

## Testing

- Unit tests (Vitest) for the server action: honeypot, invalid data, duplicate email, an email or ping failure that must not fail the submit, and a database failure that must fail it. Mock the database, SES, webhook and Turnstile.
- Keep `tests/waitlist.test.tsx` passing, and update it for the Turnstile widget.
- A manual end-to-end check on the deployed preview: one real signup arrives in the database, the inbox and the channel.

## Builder's calls (my defaults; change if you disagree)

- **Duplicate email:** the newer submit updates the existing row, and the person still sees success. No second welcome email is sent, so the list cannot be used to spam someone.
- **No email-confirmation click** in version 1. It can be added later.
- **Rate limit:** about 5 submits per IP per 10 minutes, stored in Postgres. No extra service like Redis.
- **Database connection:** use the **RDS Data API** (HTTPS with the Fargate task's IAM role). This means no database password to manage, no connection pool, and the database stays private. Drizzle supports it (`drizzle-orm/aws-data-api`). A direct `pg` connection inside the VPC also works if the Data API gets in the way.
- **Client IP for the rate limit:** read it from the header CloudFront/ALB set, and trust only that hop.
- **Infrastructure as code:** use **AWS CDK** (TypeScript) in an `infra/` folder, plus a short runbook in `docs/` for deploys, rollbacks and checking signups. One person runs the account, so the setup must be rebuildable without anyone remembering console clicks.
- **AWS region:** one region for everything (SES, Aurora, ECS). The builder picks it, close to most signups.
- **Welcome email content:** short and on-brand, following the voice rules in `docs/design-brief.md`. No invented claims or stats, and `[PLACEHOLDER: ...]` wherever a fact is unknown.

## Owner decisions (2026-11-02)

- **Domain:** `wisentry.us`, registered at Namecheap. The site is served at `https://wisentry.us` (with `www` redirecting to it), and `NEXT_PUBLIC_SITE_URL=https://wisentry.us`.
- **Team ping:** Slack. The owner creates the channel and the webhook.
- **AWS account:** the owner (Yassine) runs it alone. Setup favours infrastructure as code plus a runbook.
- **Welcome email:** replies go to the owner's Gmail, `yassineghorbel877@gmail.com`.
  - **Builder's call, needs owner check:** do **not** use the Gmail address as the SES *From* address. Gmail's DMARC policy makes mail "from" `@gmail.com` sent through SES fail authentication, so it lands in spam or gets rejected. Instead, send **From** `Wisentry <hello@wisentry.us>`, verified in SES on the Namecheap domain, with **Reply-To** set to the Gmail address. Replies still reach the owner's inbox.

## Open questions

None. The design is ready for approval.
