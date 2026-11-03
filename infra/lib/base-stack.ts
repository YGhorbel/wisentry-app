import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as iam from "aws-cdk-lib/aws-iam";
import * as rds from "aws-cdk-lib/aws-rds";
import * as secrets from "aws-cdk-lib/aws-secretsmanager";
import type { Construct } from "constructs";
import { SETTINGS } from "./settings.js";

/** Long-lived pieces: network, database, image registry, app secret and the GitHub deploy role. */
export class BaseStack extends Stack {
  readonly vpc: ec2.Vpc;
  readonly db: rds.DatabaseCluster;
  readonly repo: ecr.Repository;
  readonly appSecret: secrets.Secret;

  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);

    // No NAT gateway (saves ~$33/month): tasks get public IPs, the database sits in isolated subnets
    // and is only reached through the Data API.
    this.vpc = new ec2.Vpc(this, "Vpc", {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        { name: "public", subnetType: ec2.SubnetType.PUBLIC },
        { name: "data", subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      ],
    });

    this.db = new rds.DatabaseCluster(this, "Db", {
      engine: rds.DatabaseClusterEngine.auroraPostgres({ version: rds.AuroraPostgresEngineVersion.VER_17_7 }),
      writer: rds.ClusterInstance.serverlessV2("writer"),
      serverlessV2MinCapacity: 0,
      serverlessV2MaxCapacity: 2,
      serverlessV2AutoPauseDuration: Duration.minutes(10),
      enableDataApi: true,
      defaultDatabaseName: SETTINGS.dbName,
      vpc: this.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      storageEncrypted: true,
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
      backup: { retention: Duration.days(7) },
    });

    this.repo = new ecr.Repository(this, "Repo", {
      repositoryName: "wisentry-web",
      imageScanOnPush: true,
      lifecycleRules: [{ maxImageCount: 20 }],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // One JSON secret (cheaper than one per value). The owner fills SLACK_WEBHOOK_URL and
    // TURNSTILE_SECRET_KEY in the console; IP_HASH_SALT is generated here.
    this.appSecret = new secrets.Secret(this, "AppSecret", {
      secretName: SETTINGS.appSecretName,
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ SLACK_WEBHOOK_URL: "set-me", TURNSTILE_SECRET_KEY: "set-me" }),
        generateStringKey: "IP_HASH_SALT",
        excludePunctuation: true,
        passwordLength: 48,
      },
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const deployRole = this.githubDeployRole();

    new CfnOutput(this, "DbClusterArn", { value: this.db.clusterArn });
    new CfnOutput(this, "DbSecretArn", { value: this.db.secret!.secretArn });
    new CfnOutput(this, "AppSecretArn", { value: this.appSecret.secretArn });
    new CfnOutput(this, "RepoUri", { value: this.repo.repositoryUri });
    new CfnOutput(this, "DeployRoleArn", { value: deployRole.roleArn, description: "GitHub variable AWS_DEPLOY_ROLE_ARN" });
  }

  /** GitHub Actions on `main` can push images and run `cdk deploy` (through the CDK bootstrap roles). No keys stored. */
  private githubDeployRole(): iam.Role {
    const provider = new iam.OidcProviderNative(this, "GithubOidc", {
      url: "https://token.actions.githubusercontent.com",
      clientIds: ["sts.amazonaws.com"],
    });
    const role = new iam.Role(this, "GithubDeployRole", {
      roleName: "wisentry-github-deploy",
      maxSessionDuration: Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(provider.oidcProviderArn, {
        StringEquals: {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com:sub": `${SETTINGS.githubSubjectPrefix}:ref:refs/heads/main`,
        },
      }),
    });
    this.repo.grantPullPush(role);
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["sts:AssumeRole"],
        resources: [`arn:aws:iam::${this.account}:role/cdk-hnb659fds-*-${this.account}-${this.region}`],
      }),
    );
    return role;
  }
}
