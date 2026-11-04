# AWS runbook: wisentry.us

How the site and the waitlist backend run on AWS, and how to set them up, deploy, roll back and check signups.
Design: `docs/superpowers/specs/2026-11-02-waitlist-backend-design.md`. Everything is in **us-east-1**.

## What runs where

| Piece | AWS service | Defined in |
|---|---|---|
| DNS for `wisentry.us` | Route 53 hosted zone | `infra/lib/dns-stack.ts` (stack `WisentryDns`) |
| Database, image registry, app secret, GitHub deploy role | Aurora Serverless v2 (Postgres 17), ECR, Secrets Manager, IAM | `infra/lib/base-stack.ts` (`WisentryBase`) |
| Website, emails, CDN | ECS Fargate, ALB, CloudFront, SES, ACM | `infra/lib/web-stack.ts` (`WisentryWeb`) |

Expected cost at launch traffic is about **$30/month**:
- load balancer: about $16
- Fargate, 0.25 vCPU / 0.5 GB: about $9
- public IPv4: about $3.60
- Route 53 and the secret: about $1
- Aurora storage: about $1. Aurora compute is $0 while paused.
- SES and CloudFront: cents.

Check this monthly in **Billing → Cost Explorer**.

## First-time setup (in this order)

You need: Node 22, Docker, AWS CLI v2 signed in to the account with admin rights (`aws sts get-caller-identity` shows your account).

1. **Install and bootstrap CDK** (once per account and region):
   ```bash
   cd infra && npm ci
   export CDK_DEFAULT_ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
   npx cdk bootstrap aws://$CDK_DEFAULT_ACCOUNT/us-east-1
   ```
2. **DNS:** run `npx cdk deploy WisentryDns`. Copy the 4 values from the `NameServers` output.
   - In **Namecheap**, go to Domain List → `wisentry.us` → Manage → Nameservers → **Custom DNS**, paste the 4 values and save.
   - Wait until `dig NS wisentry.us +short` shows the `awsdns` servers. This can take 30 minutes to a few hours.
3. **Base:** run `npx cdk deploy WisentryBase`, which takes about 10 minutes. Keep its outputs: `DbClusterArn`, `DbSecretArn`, `AppSecretArn`, `RepoUri` and `DeployRoleArn`.
4. **Fill the app secret:** in **Secrets Manager → `wisentry/app` → Retrieve secret value → Edit**, set:
   - `SLACK_WEBHOOK_URL`: your Slack incoming-webhook URL (`https://hooks.slack.com/...`).
   - `TURNSTILE_SECRET_KEY`: the **secret** key of your Cloudflare Turnstile widget.
   - Leave `IP_HASH_SALT` as generated.
5. **Create the tables** (from the repo root, with the outputs from step 3):
   ```bash
   DB_CLUSTER_ARN=<DbClusterArn> DB_SECRET_ARN=<DbSecretArn> DB_NAME=wisentry npm run db:migrate
   ```
   It prints `Migrations are up to date.` when done, and waits by itself while a paused database wakes up.
   The command runs `scripts/migrate.mjs`. Do not use `drizzle-kit migrate` here: with this driver it exits with no error message at all.
   To change the tables later: edit `src/server/db/schema.ts`, run `npm run db:generate`, then `npm run db:migrate`.
   The image build in step 6 fails on purpose if the Turnstile site key or the site URL is missing.
6. **First image** (the web stack starts from the tag `bootstrap`):
   ```bash
   aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin <RepoUri without /wisentry-web>
   docker build --build-arg NEXT_PUBLIC_SITE_URL=https://wisentry.us --build-arg NEXT_PUBLIC_TURNSTILE_SITE_KEY=<site key> -t <RepoUri>:bootstrap .
   docker push <RepoUri>:bootstrap
   ```
7. **Web:** run `cd infra && npx cdk deploy WisentryWeb`. This takes about 15 minutes, because the certificates validate through DNS and CloudFront needs time to deploy. Then commit `infra/cdk.context.json`, which holds the CloudFront IP-list lookup, so CI does not need to repeat it.
8. **SES production access:** in **SES → Account dashboard → Request production access**, choose transactional mail and the website `https://wisentry.us`, and describe it as "welcome email to people who join our waitlist". Until AWS approves it, SES only sends to verified addresses. To test before then, verify your own Gmail under **SES → Identities**.
9. **GitHub:** in the repo Settings → Secrets and variables → Actions → **Variables**, add:
   - `AWS_DEPLOY_ROLE_ARN` = `DeployRoleArn`
   - `AWS_ACCOUNT_ID` = your 12-digit account id
   - `NEXT_PUBLIC_SITE_URL` = `https://wisentry.us`
   - `NEXT_PUBLIC_TURNSTILE_SITE_KEY` = the Turnstile **site** key
   - `NEXT_PUBLIC_BOOK_DEMO_URL`: optional
   - `NEXT_PUBLIC_DISCORD_URL`: optional. The hero pill falls back to the invite in `src/components/landing/cta.ts` when this is empty.

   The Deploy workflow stays off until `AWS_DEPLOY_ROLE_ARN` exists.
10. **Protect `main`** (Settings → Branches → Add rule for `main`): require a pull request and the CI check before merging, and block force pushes.
    - **Why:** the deploy role runs `cdk deploy`, and CDK's default bootstrap gives CloudFormation admin rights. Anyone who can push to `main` can therefore change the AWS account.
    - **Optional, stricter:** re-run `cdk bootstrap` with `--cloudformation-execution-policies` set to a narrower policy.

## Everyday operations

- **Deploy:** merge to `main`. The **Deploy** workflow runs lint, tests and build, pushes the image tagged with the commit SHA, then runs `cdk deploy WisentryWeb -c imageTag=<sha>`. A failed rollout rolls back automatically through the ECS circuit breaker.
- **Roll back** to an earlier commit: from `infra/`, run `npx cdk deploy WisentryWeb --exclusively -c imageTag=<older sha>`. ECR keeps the last 20 images. Alternatively, revert the commit on `main`.
- **Logs:** CloudWatch → Log groups → `WisentryWeb-Logs...`. Waitlist events are JSON lines such as `waitlist.welcome_failed` and `waitlist.notify_failed`. They never contain emails or idea text.
- **See signups:** go to **RDS → Query Editor**, connect to the cluster with "Secrets Manager ARN" = `DbSecretArn` and database `wisentry`, then run:
  ```sql
  select created_at, email, mode, country, stage, model, url, left(idea, 120) as idea
  from waitlist_signups order by created_at desc;
  ```
  For an export, use the Query Editor's "Export to CSV".
- **Missed welcome emails:** run `select email from waitlist_signups where welcome_sent_at is null;`. These are rows where SES failed. Usually this means SES was still in the sandbox. Contact them by hand or ask for a resend script.
- **Database pauses** after 10 idle minutes. The first signup after a pause waits about 15 seconds while it wakes. The app retries automatically.

## Secrets and keys

- No AWS keys are stored anywhere. GitHub signs in through OIDC, as the role `wisentry-github-deploy`, which only `main` of `Wisentry/wisentry-app` can use. The role matches GitHub's ID-based subject (`repo:Wisentry@347864243/wisentry-app@1437614038:...`); if the deploy ever fails at "Configure AWS credentials" with `Not authorized to perform sts:AssumeRoleWithWebIdentity`, compare it with `gh api repos/Wisentry/wisentry-app/actions/oidc/customization/sub` and the subject in CloudTrail's failed `AssumeRoleWithWebIdentity` event.
- Runtime secrets live only in `wisentry/app` in Secrets Manager. To rotate the Slack webhook or the Turnstile secret: edit the secret, then force a new deployment (ECS → cluster → service → Update → Force new deployment).
