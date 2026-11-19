import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import * as budgets from "aws-cdk-lib/aws-budgets";
import * as iam from "aws-cdk-lib/aws-iam";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import type { Construct } from "constructs";

/** Minimum fields for A14 (crawler counts). No query string, cookie, referer or x-forwarded-for. */
export const LOG_FIELDS = ["timestamp", "c-ip", "cs(User-Agent)", "cs-uri-stem", "sc-status", "x-edge-result-type", "x-edge-location"] as const;

/** Used when no `-c distributionArn=...` is given (plain `cdk synth`). CloudFormation rejects it, so it cannot deploy by accident. */
export const UNSET_DISTRIBUTION_ARN = "arn:aws:cloudfront::000000000000:distribution/UNSET";

const DISTRIBUTION_ARN = /^arn:aws:cloudfront::\d{12}:distribution\/[A-Z0-9]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PREFIX = "cloudfront";
/** Cost Explorer name of S3. The budget is filtered to it so the Fargate and Aurora costs of other stacks do not trip it. */
export const S3_SERVICE_NAME = "Amazon Simple Storage Service";
const BUDGET_USD = 5;

export interface LogsStackProps extends StackProps {
  /** ARN of the wisentry.us distribution, copied from the CloudFront console (WisentryWeb has no output for it). */
  distributionArn?: string;
  /** Receives the budget alerts. Comes from `-c alertEmail=<address>`, never from code. Required with a real distributionArn. */
  alertEmail?: string;
}

/**
 * CloudFront standard logging v2 to S3 for the wisentry.us distribution (issue #93). Standalone: it references no other
 * stack and does not touch the distribution's own config; the delivery resources just point at its ARN.
 * Also holds a $5/month S3-only budget that emails alertEmail at 80% actual and 100% forecast.
 * Deployed by hand only, after approval: npx cdk deploy WisentryLogs --exclusively -c distributionArn=<arn> -c alertEmail=<email>
 */
export class LogsStack extends Stack {
  readonly bucket: s3.Bucket;

  constructor(scope: Construct, id: string, props: LogsStackProps) {
    super(scope, id, props);
    const distributionArn = props.distributionArn ?? UNSET_DISTRIBUTION_ARN;
    if (!DISTRIBUTION_ARN.test(distributionArn)) throw new Error("distributionArn is not a CloudFront distribution ARN");

    const alertEmail = props.alertEmail;
    // A real deploy must carry the alert; only the UNSET placeholder (plain synth, cannot deploy) may go without.
    if (distributionArn !== UNSET_DISTRIBUTION_ARN && !(alertEmail && EMAIL.test(alertEmail))) {
      throw new Error("alertEmail is required (a valid email, via -c alertEmail=<email>) when distributionArn is set");
    }

    // Logs hold IPs: private, encrypted, TLS only, ACLs off, no versioning (versions would outlive the 30 days).
    this.bucket = new s3.Bucket(this, "Logs", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      versioned: false,
      lifecycleRules: [{ expiration: Duration.days(30), abortIncompleteMultipartUploadAfter: Duration.days(1) }],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // Only the log delivery service, only under the log prefix, only for this account's delivery sources.
    this.bucket.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: "AllowLogDeliveryWrite",
        effect: iam.Effect.ALLOW,
        principals: [new iam.ServicePrincipal("delivery.logs.amazonaws.com")],
        actions: ["s3:PutObject"],
        resources: [this.bucket.arnForObjects(`${PREFIX}/AWSLogs/${this.account}/*`)],
        conditions: {
          StringEquals: { "aws:SourceAccount": this.account, "s3:x-amz-acl": "bucket-owner-full-control" },
          ArnLike: { "aws:SourceArn": `arn:aws:logs:${this.region}:${this.account}:delivery-source:*` },
        },
      }),
    );

    const source = new logs.CfnDeliverySource(this, "Source", {
      name: "wisentry-cloudfront",
      logType: "ACCESS_LOGS",
      resourceArn: distributionArn,
    });
    const destination = new logs.CfnDeliveryDestination(this, "Destination", {
      name: "wisentry-cloudfront-s3",
      deliveryDestinationType: "S3",
      outputFormat: "w3c",
      destinationResourceArn: this.bucket.arnForObjects(PREFIX),
    });
    const delivery = new logs.CfnDelivery(this, "Delivery", {
      deliverySourceName: source.name,
      deliveryDestinationArn: destination.attrArn,
      recordFields: [...LOG_FIELDS],
    });
    // The service checks the bucket policy when the delivery is created.
    delivery.node.addDependency(this.bucket.policy!);

    if (alertEmail) {
      const notify = (type: "ACTUAL" | "FORECASTED", threshold: number): budgets.CfnBudget.NotificationWithSubscribersProperty => ({
        notification: { notificationType: type, comparisonOperator: "GREATER_THAN", threshold, thresholdType: "PERCENTAGE" },
        subscribers: [{ subscriptionType: "EMAIL", address: alertEmail }],
      });
      new budgets.CfnBudget(this, "S3Budget", {
        budget: {
          budgetType: "COST",
          timeUnit: "MONTHLY",
          budgetLimit: { amount: BUDGET_USD, unit: "USD" },
          costFilters: { Service: [S3_SERVICE_NAME] },
        },
        notificationsWithSubscribers: [notify("ACTUAL", 80), notify("FORECASTED", 100)],
      });
    }

    new CfnOutput(this, "LogsBucketName", { value: this.bucket.bucketName });
    new CfnOutput(this, "LogsBucketArn", { value: this.bucket.bucketArn });
  }
}
