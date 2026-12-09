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

## Agents service: Bedrock access

The agents server (Mastra, `agents/`) calls Amazon Bedrock for every model tier and for embeddings. It finds credentials through the standard Node provider chain (`fromNodeProviderChain`), so it never needs a key in the repo, the image or Secrets Manager.

**Models it calls (us-east-1, on-demand; since step Q, 2026-11-16, also Kimi K2.5 as the writer and Sonnet 4.6 through its US profile as the read-through):** `amazon.nova-lite-v1:0`, `amazon.nova-pro-v1:0`, `mistral.mistral-large-3-675b-instruct`, `nvidia.nemotron-super-3-120b`, `qwen.qwen3-next-80b-a3b`, `deepseek.v3.2`, `cohere.embed-v4:0`. Change this list when a default in `agents/src/models.ts` changes. An inference-profile id (`us.<model>`) also needs the profile ARN and the foundation-model ARN in every region the profile routes to.

**Policy (the same text for the local role and the ECS task role):**

```json
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["bedrock:InvokeModel","bedrock:InvokeModelWithResponseStream"],"Resource":[
  "arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0",
  "arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-pro-v1:0",
  "arn:aws:bedrock:us-east-1::foundation-model/mistral.mistral-large-3-675b-instruct",
  "arn:aws:bedrock:us-east-1::foundation-model/nvidia.nemotron-super-3-120b",
  "arn:aws:bedrock:us-east-1::foundation-model/qwen.qwen3-next-80b-a3b",
  "arn:aws:bedrock:us-east-1::foundation-model/deepseek.v3.2",
  "arn:aws:bedrock:us-east-1::foundation-model/cohere.embed-v4:0",
  "arn:aws:bedrock:us-east-1::foundation-model/moonshotai.kimi-k2.5",
  "arn:aws:bedrock:us-east-1:025158345109:inference-profile/us.anthropic.claude-sonnet-4-6",
  "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-sonnet-4-6",
  "arn:aws:bedrock:us-east-2::foundation-model/anthropic.claude-sonnet-4-6",
  "arn:aws:bedrock:us-west-2::foundation-model/anthropic.claude-sonnet-4-6"]}]}
```

The eval task role (`infra/lib/eval-stack.ts`) also allows the step Q candidates that answered a test call on 2026-11-16: `openai.gpt-oss-120b-1:0`, `moonshotai.kimi-k2.5`, `zai.glm-4.7`, `zai.glm-5`, `minimax.minimax-m2.5`, and through US profiles (profile ARN plus the model in us-east-1, us-east-2 and us-west-2) Claude Sonnet 4.6, Haiku 4.5 and Opus 4.6. The local role above does not need them. `MODEL_*=bedrock/<id> scripts/aws-eval.sh run <eval>` passes one model override to a task.

The Converse API (used by `@ai-sdk/amazon-bedrock`) is authorised by these two actions.

### Local (Docker Compose)

To run the whole alpha path locally in free mode, with no AWS and no Bedrock, see [`docs/runbook-alpha-local.md`](runbook-alpha-local.md).

1. **AWS console (optional, recommended):** IAM → Roles → Create role → "AWS account", this account, MFA not required (a container cannot type a code). Name `wisentry-agents-bedrock-local`, inline policy above.
2. **PC:** add to `~/.aws/config`:
   ```
   [profile wisentry-bedrock]
   role_arn = arn:aws:iam::025158345109:role/wisentry-agents-bedrock-local
   source_profile = default
   region = us-east-1
   ```
   Check: `aws sts get-caller-identity --profile wisentry-bedrock --query Arn --output text` ends in `assumed-role/wisentry-agents-bedrock-local/...`.
3. `compose.yaml` mounts `~/.aws` read-only into the agents container and sets `AWS_PROFILE` (default `wisentry-bedrock`) and `AWS_REGION` (default `us-east-1`). Without the role, put `AWS_PROFILE=default` in the root `.env`.
4. Check, after `docker compose up -d agents` (prints only true or false):
   ```bash
   docker compose exec agents node -e "require('@aws-sdk/credential-providers').fromNodeProviderChain()().then(c=>console.log('creds ok:',!!c.accessKeyId)).catch(e=>console.log('creds FAIL:',e.name))"
   ```
   A permission error means the files under `~/.aws` are not owned by uid 1000 (the container's `node` user).

### ECS (not built yet: there is no agents service in `infra/` today)

When the agents service is added:

- Grant the **task role** (not the execution role) the policy above. In CDK: `task.taskRole.addToPrincipalPolicy(new iam.PolicyStatement({ actions: ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"], resources: [/* the ARNs above */] }))`, and cover it with an assertion in `infra/test/stacks.test.ts`.
- Set `AWS_REGION=us-east-1` in the container environment. The SDK picks up the role through `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI`, which `hasAwsCredentials` already accepts. Never pass `AWS_ACCESS_KEY_ID` or a profile.
- Engine keys (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `PERPLEXITY_API_KEY`) go into Secrets Manager and reach the container with `ecs.Secret.fromSecretsManager`.
- Egress: Bedrock through an interface VPC endpoint (`com.amazonaws.us-east-1.bedrock-runtime`). The four engine APIs and public pages need a NAT gateway (about $32 a month): decide at the deploy step.
- Verify after the first deploy: CloudTrail → Event history, event name `InvokeModel`, user name = the task role's session.

## CloudFront access logs (stack `WisentryLogs`)

The stack (`infra/lib/logs-stack.ts`) turns on CloudFront standard access logging (v2 delivery, W3C format) for the wisentry.us distribution. It feeds the A14 AI-crawler log upload, which only needs counts. It is standalone: it points at the distribution by ARN and does not change `WisentryWeb`. CI never deploys it. The founder deployed it on 2026-11-17 (`CREATE_COMPLETE`, us-east-1).

**What it creates.** A private S3 bucket (all public access blocked, S3-managed encryption, TLS only, no ACLs, no versioning) where log files land under the `cloudfront/` prefix and expire after 30 days. Logged fields: timestamp, client IP, user agent, URI path, status, edge result type and edge location. No query string, cookie or referer. The bucket policy lets only the log delivery service write under that prefix. Outputs: `LogsBucketName`, `LogsBucketArn`.

**Privacy.** Log lines contain client IPs. Read only counts from them (the A14 upload) and never copy lines, IPs or files anywhere else.

**Deploy** (from `infra/`, on the founder's PC, after approval). Both context values are required:

```bash
npx cdk deploy WisentryLogs --exclusively -c distributionArn=<CloudFront distribution ARN> -c alertEmail=<alert email>
```

- Find the ARN in the CloudFront console (the distribution's General tab) or with `ListDistributions`. `WisentryWeb` has no output for it.
- Without the two values, `cdk synth` uses a placeholder ARN and creates no budget; a placeholder ARN cannot deploy, and a real ARN without `alertEmail` fails at synth.
- Never write the real email in the repo or the docs.

**Budget.** The stack also creates a $5/month budget filtered to S3 cost only, so the Fargate and Aurora costs of other stacks do not trip it. It emails `alertEmail` when actual spend passes 80% and when forecast spend passes 100%. AWS may send a subscription confirmation email first: confirm it, or the alerts will not arrive.

**Cost.** Small and bounded by the $5 alert: the logs are one small bucket that empties itself after 30 days. There is no estimate in the code or the docs, so no figure is given here.

**Check it works.**
1. CloudFormation → stack `WisentryLogs` → status `CREATE_COMPLETE` (or `UPDATE_COMPLETE`).
2. S3 → the `LogsBucketName` bucket → objects under `cloudfront/`. They appear within about 15 minutes of traffic on wisentry.us.

**Remove it** (from `infra/`): `npx cdk destroy WisentryLogs`. The bucket has the `RETAIN` removal policy, so destroy leaves the bucket and its logs in place: empty and delete it by hand in the S3 console afterwards if you no longer want them (the 30-day expiry clears the files either way). The delivery and the budget are deleted with the stack, and the CloudFront distribution is not touched.

## Evals on AWS (stack `WisentryEval`)

Full AWS is the default (2026-11-11): the accuracy replays and paid runs execute as one-off Fargate tasks, not on the PC. The stack (`infra/lib/eval-stack.ts`) is standalone: its own VPC with public subnets and no NAT, a security group with no inbound rule, the private image repository `wisentry-agents-eval`, the log group `/wisentry/eval` (30 days), a private results bucket (files deleted after 30 days), the secret `wisentry/eval-engines` (the four engine keys, "set-me" until you fill them) and the task family `wisentry-eval` (1 vCPU, 2 GB). The task role may call only the Bedrock models listed above and write to the bucket. CI never deploys it, and an infra test proves the web and base stacks are identical with or without it.

**Cost.** About $0.50 a month while it exists (the secret $0.40, the image about $0.10). A 20-minute run is about $0.02 of Fargate and public IP, plus its Bedrock tokens.

1. **PC, once:** deploy only this stack.
   ```bash
   cd infra && npx cdk deploy WisentryEval --exclusively
   ```
   Check: `aws cloudformation describe-stacks --stack-name WisentryEval --query "Stacks[0].StackStatus"` prints `CREATE_COMPLETE`.
2. **PC, after each change to `agents/`:** build and push the eval image. The site snapshots in your local `agents/fixtures/real-sites/snapshots/` go into the image; `.env` never does.
   ```bash
   scripts/aws-eval.sh push
   ```
3. **PC:** start an eval (this spends Bedrock tokens), then follow it.
   ```bash
   scripts/aws-eval.sh run brief --adjusted
   ```
   ```bash
   scripts/aws-eval.sh logs <task id>
   ```
   Names: `brief`, `streaks`, `insights`, `opportunities`, `onboarding`, `verifier`, `live`, `vis-judge`. Extra arguments go to the script. Result files land in `s3://<BucketName>/runs/<stamp>-<name>/`; the log line `results:` gives the path.
4. **Before a paid visibility run only:** AWS console → Secrets Manager → `wisentry/eval-engines` → Retrieve secret value → Edit, and replace each `set-me`.
5. **To remove it:** `cd infra && npx cdk destroy WisentryEval`. The bucket and the secret are kept (delete them by hand).

### Visibility live run (V2-f) on AWS

One capped real run on the four answer-engine APIs, in memory (no database), as the eval task `vis-run`. Spends real money at the four providers and a little on Bedrock (the judge). Quote first, then confirm.

1. **Websites, once:** create one key at each provider and set a hard spend limit of $5 there (OpenAI project budget, Anthropic workspace limit, Perplexity prepaid credit; Google AI Studio has no hard stop, so add a $5 budget alert in Google Cloud Billing).
2. **AWS console → Secrets Manager → `wisentry/eval-engines` → Retrieve secret value → Edit:** replace each `set-me` with the key (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `PERPLEXITY_API_KEY`). The keys never go into the repo, the image or the chat. A secret change needs no redeploy; the next task reads it.
3. **PC, quote only (nothing is asked, no cost):**
   ```bash
   scripts/aws-eval.sh run vis-run --models openai=<id>,anthropic=<id>,gemini=<id>,perplexity=<id>
   ```
   Read the `quote` block in the log: jobs, worst-case dollars per engine, anything skipped.
4. **PC, smoke run first (one prompt, 4 answers, about $0.05):** add `--limit-prompts 1 --confirm --max-usd 0.30`. Check each engine answered (`byEngine` in the log) before the full run, because the four request shapes are verified against the real APIs only now.
5. **PC, the full run (5 prompts × 4 engines = 20 answers):** the same command with `--confirm --max-usd 1.00`.
6. **PC, fetch the result files and label the answers:**
   ```bash
   aws s3 cp s3://<BucketName>/runs/<stamp>-vis-run/ ./vis-live --recursive
   ```
   ```bash
   cd agents && npx tsx scripts/label-vis-set.ts ../vis-live/fixtures/visibility/results/vis-live-<id>/real-set.jsonl
   ```
   You label every answer yourself; the judge's verdicts are in a separate file you do not open until you are done.
7. **PC, score the judge on your labels (about $0.01, Bedrock):**
   ```bash
   cd agents && npm run eval:vis-judge -- --judge llm --set ../vis-live/fixtures/visibility/results/vis-live-<id>/real-set.jsonl --run
   ```
   Pass: verdict accuracy at least 0.85 and mention F1 at least 0.95 on your labels. If it fails, set `MODEL_VIS_JUDGE=bedrock/deepseek.v3.2` and score the same file again.
8. **After the run, remove the keys' power:** delete the four keys at the providers (or let the $5 limits run out) and set the secret back to `set-me`.
