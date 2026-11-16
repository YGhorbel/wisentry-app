import { CfnOutput, Duration, RemovalPolicy, SecretValue, Stack, type StackProps } from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as iam from "aws-cdk-lib/aws-iam";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as secrets from "aws-cdk-lib/aws-secretsmanager";
import type { Construct } from "constructs";

/**
 * The Bedrock models the agents package calls (agents/src/models.ts defaults, the Verifier, the eval and visibility judges, the embedder).
 * Keep in step with docs/runbook-aws.md, "Agents service: Bedrock access". On-demand ids only: an inference profile (us.<id>) needs more ARNs.
 */
export const BEDROCK_MODELS = [
  "amazon.nova-lite-v1:0",
  "amazon.nova-pro-v1:0",
  "mistral.mistral-large-3-675b-instruct",
  "nvidia.nemotron-super-3-120b",
  "qwen.qwen3-next-80b-a3b",
  "deepseek.v3.2",
  "cohere.embed-v4:0",
  // Step Q candidates (2026-11-16): each answered a test call on this account; ids that were refused are not listed (04-build-order.md item 123).
  "openai.gpt-oss-120b-1:0",
  "moonshotai.kimi-k2.5",
  "zai.glm-4.7",
  "zai.glm-5",
  "minimax.minimax-m2.5",
] as const;

/**
 * The report's read-through model (brick 7): Claude Sonnet 4.6 through the US inference profile. A profile call needs the profile itself and the model in each
 * region the profile routes to (read with GetInferenceProfile on 2026-11-15). Exact ARNs only, no wildcards.
 */
export const CLAUDE_PROFILE = "us.anthropic.claude-sonnet-4-6";
export const CLAUDE_MODEL = "anthropic.claude-sonnet-4-6";
export const CLAUDE_ROUTING_REGIONS = ["us-east-1", "us-east-2", "us-west-2"] as const;
/** Step Q candidates reached through a US profile that routes to the same three regions (read with GetInferenceProfile on 2026-11-16). */
export const CLAUDE_EXTRA = [
  { profile: "us.anthropic.claude-haiku-4-5-20251001-v1:0", model: "anthropic.claude-haiku-4-5-20251001-v1:0" },
  { profile: "us.anthropic.claude-opus-4-6-v1", model: "anthropic.claude-opus-4-6-v1" },
] as const;

/** The four answer engines of the visibility run (V2-f). The owner fills the values in the console; "set-me" until then. */
export const ENGINE_KEYS = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "PERPLEXITY_API_KEY"] as const;

/**
 * Evals and paid runs on AWS (full AWS, 2026-11-11): one-off Fargate tasks started by hand (`scripts/aws-eval.sh`), never a service.
 * Standalone on purpose: its own VPC (public subnets, no NAT, so no hourly cost) and no reference to the web, base or DNS stacks, so
 * `cdk deploy WisentryEval --exclusively` never changes the live site. CI does not deploy it (deploy.yml deploys WisentryWeb only).
 */
export class EvalStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);

    const vpc = new ec2.Vpc(this, "Vpc", {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [{ name: "public", subnetType: ec2.SubnetType.PUBLIC }],
    });
    // Outbound only (Bedrock, ECR, S3, Secrets Manager, the engine APIs); nothing can connect in.
    const sg = new ec2.SecurityGroup(this, "TaskSg", { vpc, description: "Eval tasks: outbound only", allowAllOutbound: true });

    const repo = new ecr.Repository(this, "Repo", {
      repositoryName: "wisentry-agents-eval",
      imageScanOnPush: true,
      lifecycleRules: [{ maxImageCount: 3 }],
      removalPolicy: RemovalPolicy.DESTROY,
      emptyOnDelete: true,
    });

    // Result files of each run. Private, encrypted, TLS only, deleted after 30 days.
    const bucket = new s3.Bucket(this, "Results", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      lifecycleRules: [{ expiration: Duration.days(30) }],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const engineSecret = new secrets.Secret(this, "EngineKeys", {
      secretName: "wisentry/eval-engines",
      // Placeholders only (not secret): the owner replaces each "set-me" in the console before a paid run.
      secretObjectValue: Object.fromEntries(ENGINE_KEYS.map((k) => [k, SecretValue.unsafePlainText("set-me")])),
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const cluster = new ecs.Cluster(this, "Cluster", { vpc, clusterName: "wisentry-eval" });
    const logGroup = new logs.LogGroup(this, "Logs", {
      logGroupName: "/wisentry/eval",
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const task = new ecs.FargateTaskDefinition(this, "Task", {
      family: "wisentry-eval",
      cpu: 1024,
      memoryLimitMiB: 2048,
      runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.X86_64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
    });
    task.addContainer("eval", {
      image: ecs.ContainerImage.fromEcrRepository(repo, "latest"),
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: "eval", logGroup }),
      environment: { AWS_REGION: this.region, EVAL_BUCKET: bucket.bucketName },
      secrets: Object.fromEntries(ENGINE_KEYS.map((k) => [k, ecs.Secret.fromSecretsManager(engineSecret, k)])),
    });

    // The task role (what the code runs as): only our Bedrock models, and writes to the results bucket. No keys anywhere.
    task.taskRole.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
        resources: [
          ...BEDROCK_MODELS.map((m) => `arn:aws:bedrock:${this.region}::foundation-model/${m}`),
          `arn:aws:bedrock:${this.region}:${this.account}:inference-profile/${CLAUDE_PROFILE}`,
          ...CLAUDE_ROUTING_REGIONS.map((r) => `arn:aws:bedrock:${r}::foundation-model/${CLAUDE_MODEL}`),
          ...CLAUDE_EXTRA.flatMap((c) => [
            `arn:aws:bedrock:${this.region}:${this.account}:inference-profile/${c.profile}`,
            ...CLAUDE_ROUTING_REGIONS.map((r) => `arn:aws:bedrock:${r}::foundation-model/${c.model}`),
          ]),
        ],
      }),
    );
    bucket.grantReadWrite(task.taskRole);

    new CfnOutput(this, "ClusterName", { value: cluster.clusterName });
    new CfnOutput(this, "TaskFamily", { value: "wisentry-eval" });
    new CfnOutput(this, "SubnetIds", { value: vpc.publicSubnets.map((s) => s.subnetId).join(",") });
    new CfnOutput(this, "SecurityGroupId", { value: sg.securityGroupId });
    new CfnOutput(this, "RepoUri", { value: repo.repositoryUri });
    new CfnOutput(this, "BucketName", { value: bucket.bucketName });
    new CfnOutput(this, "LogGroupName", { value: logGroup.logGroupName });
    new CfnOutput(this, "EngineSecretName", { value: "wisentry/eval-engines" });
  }
}
