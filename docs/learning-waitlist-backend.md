# Learning guide: how the waitlist backend works

A plain-language walkthrough of what we built, why, and what each piece teaches you.
Written 2026-11-02. Technical details live in `docs/superpowers/specs/2026-11-02-waitlist-backend-design.md` (the design) and `docs/runbook-aws.md` (the setup steps).

## 1. The big picture

Before: the waitlist form looked finished, but the submit button only waited 600 ms and threw the data away.

After: when someone joins, four things happen.

1. Their details are **saved** in a database.
2. They get a **welcome email** from `hello@wisentry.us`.
3. You get a **Slack message** in `#waitlist`.
4. Bots and floods are **blocked** before any of that.

```
Browser (dialog)
   │  submit
   ▼
Server Action  ──►  1. is it a bot? (hidden field, Turnstile)
                    2. too many tries from this visitor?
                    3. is the data valid? (checked again on the server)
                    4. save it in the database      ◄── the ONLY step that decides success
                          │
                          ▼  after the answer is sent back
                    5. welcome email (SES)
                    6. Slack message
```

**Lesson: only one step decides success.** If the email or Slack fails, the person still joined, so they still see "You are on the waitlist". We never tell someone they joined when nothing was saved.

## 2. What happens on the server, step by step

The code lives in `src/server/waitlist/`. Each file does one job.

| Step | File | What it does | Why |
|---|---|---|---|
| Check the data | `submission.ts` | Rejects wrong types, unknown choices, over-long text. Lowercases the email. | **Never trust the browser.** Anyone can send data straight to the server without using your form, so the server checks everything again. |
| Honeypot | `submission.ts`, `WaitlistDialog.tsx` | A hidden field people never see. Bots fill every field, so a filled one means bot. We still answer "success". | The bot learns nothing, so it can't adapt. |
| Human check | `turnstile.ts` | Asks Cloudflare "is this token real?". Any error counts as "no". | **Fail closed:** when unsure, say no. Invisible, so real people never solve a puzzle. |
| Rate limit | `service.ts`, `client-ip.ts` | Max 5 submits per visitor per 10 minutes. The visitor is identified by a *salted hash* of their IP, never the raw IP. | Stops floods. Hashing means the database holds no raw IP addresses. |
| Save | `db/store.ts` | One "upsert": insert, or update if the email already exists. | Same person twice = one row, never two. |
| Welcome email | `email.ts`, `emails/WelcomeEmail.tsx` | Renders the email and sends it through Amazon SES. | Email is the main reason to have a waitlist. |
| Slack | `slack.ts` | Posts the signup to your channel, with text **escaped** so nobody can sneak `<!channel>` in. | User text is untrusted. Slack would treat `<!channel>` as a command, so we neutralise it. |

The glue is `service.ts` (the `joinWaitlist` function). It runs the steps in order and decides what to return.
The entry point from the page is `src/app/actions/waitlist.ts`, a **Server Action**: a function the browser can call as if it were local, while the code actually runs on the server.

## 3. Ideas worth learning

**Server Action.** In Next.js 16, a function marked `"use server"` runs only on the server. The browser calls it over a POST request. Next.js adds protections (an origin check against forged requests), but you must still validate input yourself.

**`after()`.** Next.js can run work *after* it has already answered the visitor. We use it for the email and the Slack message so the person isn't kept waiting on them, and so their failure can't turn a saved signup into an error.

**Idempotency (safe to repeat).** Double-clicks, retries and two browser tabs all happen. We made repeating a submit harmless:
- the same email updates one row instead of making two;
- the welcome email is **claimed** in the database first (`claimWelcome`), so two racing submits can't both send it. The review found this bug: two quick submits could both read "not sent yet" and both send.

**Dependency injection (why the code is easy to test).** `service.ts` never imports AWS or Slack directly. It receives them as a bundle (`JoinDeps`). In tests we hand it fakes, so we test the real logic without AWS. In local dev, `actions/waitlist.ts` hands it an in-memory database and just prints "would send email".

**Dev mode vs production.** With no AWS settings, the app runs with fakes, so `npm run dev` just works. In production (`DEPLOY_ENV=production`) it **refuses to start** if any setting is missing (`src/server/config.ts`). A half-configured deploy must fail loudly, not silently drop signups.

**TDD (test-driven development).** For each piece we wrote the test first, watched it fail for the right reason, then wrote the code. A test you never saw fail proves nothing. You can see this in `tests/server/`.

**Build-time checks.** Public values like the site URL and Turnstile key are baked into the JavaScript at build time. `src/lib/build-env.ts` makes a production build fail if they're missing, rather than shipping a form where every signup is rejected.

## 4. The database

- **Aurora Serverless v2 (Postgres)**: a real Postgres database that grows and shrinks, and **pauses when idle**, so it costs about $1/month at launch.
- **Data API**: instead of opening a network connection with a password, the app calls the database over HTTPS using its AWS identity. No password in the app, no connection pool, and the database stays private.
- **Pause trade-off:** the first signup after a pause waits ~15 seconds for the database to wake. The app retries automatically (`store.ts`), and CloudFront waits up to 60 seconds.
- **Tables** (`src/server/db/schema.ts`, SQL in `drizzle/0000_waitlist.sql`):
  - `waitlist_signups`: one row per email, with timestamps for when the welcome and the Slack message were handled.
  - `waitlist_attempts`: one row per submit, only for the rate limit.
- **Drizzle** is the library that writes the SQL from TypeScript. `npm run db:migrate` (the script `scripts/migrate.mjs`) creates the tables. We don't use `drizzle-kit migrate` because with this driver it quits without printing why.
- The same database can hold future data (users, agent results). Add tables, don't make a new database.

## 5. The AWS pieces, in plain words

Everything is defined as code in `infra/` using **AWS CDK**. This is called *infrastructure as code*: instead of clicking in the console and forgetting what you clicked, the setup is a reviewed, versioned, repeatable file.

| Piece | What it is | Why we need it |
|---|---|---|
| **Route 53** | AWS's DNS: the phone book that turns `wisentry.us` into a server address | We moved your nameservers from Namecheap to AWS so AWS controls the domain's records |
| **ACM** | Free HTTPS certificates | The padlock. AWS proves you own the domain by checking a DNS record |
| **ECR** | A storage shelf for Docker images | Holds each version of the website |
| **ECS Fargate** | Runs a Docker container without managing a server | Runs the website. Smallest size, about $9/month |
| **ALB (load balancer)** | The front door to the container | Locked so only CloudFront can reach it |
| **CloudFront** | A global network in front of the site | Handles HTTPS, caches the built assets, redirects `www` to `wisentry.us` |
| **SES** | Amazon's email sending | Sends the welcome email. Starts in a "sandbox" until AWS approves production access |
| **Secrets Manager** | A safe for passwords and keys | Holds your Slack URL and Turnstile secret, never in git |
| **IAM** | Who may do what in AWS | The app can only talk to its own database and send email, nothing else |
| **OIDC** | GitHub proves who it is to AWS with short-lived tokens | The deploy works with **no AWS keys stored in GitHub** |

**Why a Docker container and not Amplify?** AWS documents Amplify only up to Next.js 15, and it has no streaming. This app is on Next.js 16 with `cacheComponents`, which needs streaming. A container runs the site exactly like `next start` on your PC.

**Why no NAT gateway?** It costs about $33/month. The containers get public IPs instead, and the database is reached through the Data API, so it needs no internet route at all.

**Why is only part of the site cached?** CloudFront ignores a header Next.js uses to tell page HTML apart from its streaming data. Caching pages could serve the wrong one, so only `/_next/static/*` (files with a hash in their name that never change) is cached.

## 6. Email: why not send from your Gmail?

Gmail's anti-spoofing rules (**DMARC**) reject mail that claims to be from `@gmail.com` but is sent by another server. So the email is sent **from** `hello@wisentry.us`, and **Reply-To** is your Gmail. People reply, and you still get it.

Three DNS records prove an email is really yours:
- **DKIM**: a signature on each email (SES creates the records for you).
- **SPF**: lists which servers may send for your domain.
- **DMARC**: the policy telling receivers what to do with mail that fails.

## 7. Deploying

- **Docker** (`Dockerfile`): builds a small image of the site. The build stops if the site URL or Turnstile key is missing.
- **GitHub Actions** (`.github/workflows/deploy.yml`): on every push to `main`: lint, test, build, push the image tagged with the commit, then `cdk deploy`. A failed rollout rolls back by itself.
- **CI** (`.github/workflows/ci.yml`) runs lint, tests and build on every PR.
- Rolling back = deploying an older commit's image tag (see the runbook).

## 8. Mistakes the review caught (the best lessons)

A fresh reviewer read the whole branch and found real bugs that tests missed:

1. **Every page would have failed with a 502.** CloudFront forwards the visitor's `Host` header, then checks the server's certificate against it. The certificate only covered `origin.wisentry.us`. Fix: the certificate now also covers `wisentry.us` and `www.wisentry.us`. *Lesson: infrastructure can fail in ways unit tests can't see. Review and a real deploy test matter.*
2. **Two welcome emails.** Check-then-act races: two requests both saw "not sent". Fix: an atomic claim in one database statement.
3. **Saved but shown as failed.** The database wake-up could outlast CloudFront's 30-second limit. Fix: a 60-second limit.
4. **No length limits** on email, website and audience. Huge input could break the Slack message. Fix: limits on both the form and the server.
5. **A missing key would silently break every signup.** Fix: fail the build instead.
6. **Your Gmail address was going to be public** in a DNS record. Fix: removed.

## 9. Where things are

| Area | Path |
|---|---|
| The form | `src/components/landing/WaitlistDialog.tsx` |
| Server entry point | `src/app/actions/waitlist.ts` |
| Logic | `src/server/waitlist/*` and `src/server/config.ts` |
| Database | `src/server/db/*`, `drizzle/` |
| Email template | `src/emails/WelcomeEmail.tsx` |
| Tests | `tests/server/*`, `tests/waitlist.test.tsx`, `infra/test/` |
| AWS as code | `infra/lib/*` |
| Docker | `Dockerfile` |
| Deploy | `.github/workflows/deploy.yml` |
| Step-by-step setup | `docs/runbook-aws.md` |

## 10. Small glossary

- **DNS / nameserver:** the internet's phone book / the server that answers "where is wisentry.us?".
- **Container:** your app and everything it needs, packed to run the same anywhere.
- **Environment variable:** a setting given to the app from outside the code (so secrets stay out of git).
- **Upsert:** insert a new row, or update it if it already exists.
- **Rate limit:** a cap on how often one visitor may do something.
- **CSRF:** a trick where another website makes your browser send a request you didn't intend. Next.js checks the request's origin to block it.
- **CSP:** a security header listing which sites a page may load scripts from. We added Cloudflare for Turnstile.
- **SES sandbox:** a mode where Amazon only lets you email addresses you verified, until you ask for production access.

## 11. Good next things to learn (in this order)

1. Read `src/server/waitlist/service.ts` and `tests/server/service.test.ts` side by side. It's the clearest example of the whole design.
2. Run `npm test` and break something on purpose. See which test fails.
3. Open `infra/lib/web-stack.ts` and match each block to the table in section 5.
4. After the AWS setup, open CloudWatch logs and watch a real signup go through.
5. Read the Next.js docs in `node_modules/next/dist/docs/01-app/02-guides/server-actions.md` and `data-security.md`.
