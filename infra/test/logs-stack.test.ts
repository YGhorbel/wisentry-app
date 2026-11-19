import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { buildApp } from "../lib/app.js";
import { BaseStack } from "../lib/base-stack.js";
import { DnsStack } from "../lib/dns-stack.js";
import { LOG_FIELDS, LogsStack, UNSET_DISTRIBUTION_ARN } from "../lib/logs-stack.js";
import { WebStack } from "../lib/web-stack.js";

const env = { account: "123456789012", region: "us-east-1" };
const ARN = "arn:aws:cloudfront::123456789012:distribution/E1ABCDEFGHIJK";
const EMAIL = "ops@example.com";
const { logs, base, web } = buildApp(new App({ context: { imageTag: "abc123", distributionArn: ARN, alertEmail: EMAIL } }), env);
const t = Template.fromStack(logs);
const json = JSON.stringify(t.toJSON());

describe("LogsStack", () => {
  it("is standalone: it imports nothing, and the live stacks are identical with and without it", () => {
    expect(json).not.toContain("Fn::ImportValue");
    const app = new App({ context: { imageTag: "abc123" } });
    const dns = new DnsStack(app, "WisentryDns", { env });
    const oldBase = new BaseStack(app, "WisentryBase", { env });
    const oldWeb = new WebStack(app, "WisentryWeb", { env, base: oldBase, zone: dns.zone, imageTag: "abc123" });
    expect(Template.fromStack(base).toJSON()).toEqual(Template.fromStack(oldBase).toJSON());
    expect(Template.fromStack(web).toJSON()).toEqual(Template.fromStack(oldWeb).toJSON());
  });

  it("has a private, encrypted, TLS-only bucket with ACLs off, no versioning, and 30-day expiry", () => {
    t.resourceCountIs("AWS::S3::Bucket", 1);
    t.hasResource("AWS::S3::Bucket", {
      DeletionPolicy: "Retain",
      Properties: {
        PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
        BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } }] },
        OwnershipControls: { Rules: [{ ObjectOwnership: "BucketOwnerEnforced" }] },
        VersioningConfiguration: Match.absent(),
        LifecycleConfiguration: {
          Rules: Match.arrayWith([
            Match.objectLike({ Status: "Enabled", ExpirationInDays: 30, AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } }),
          ]),
        },
      },
    });
    t.hasResourceProperties("AWS::S3::BucketPolicy", {
      PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({ Effect: "Deny", Condition: { Bool: { "aws:SecureTransport": "false" } } })]) },
    });
  });

  it("lets only the log delivery service write, to the log prefix, for this account and the delivery sources here", () => {
    const policy = Object.values(t.findResources("AWS::S3::BucketPolicy"))[0] as { Properties: { PolicyDocument: { Statement: Array<Record<string, unknown>> } } };
    const allows = policy.Properties.PolicyDocument.Statement.filter((s) => s.Effect === "Allow");
    expect(allows).toHaveLength(1);
    const a = allows[0] as { Principal: unknown; Action: unknown; Resource: unknown; Condition: unknown };
    expect(a.Principal).toEqual({ Service: "delivery.logs.amazonaws.com" });
    expect(a.Action).toBe("s3:PutObject");
    expect(JSON.stringify(a.Resource)).toContain("/cloudfront/AWSLogs/123456789012/*");
    const cond = JSON.stringify(a.Condition);
    expect(cond).toContain("aws:SourceAccount");
    expect(cond).toContain("123456789012");
    expect(cond).toContain("arn:aws:logs:us-east-1:123456789012:delivery-source:*");
    expect(cond).toContain("bucket-owner-full-control");
  });

  it("points a v2 ACCESS_LOGS delivery source at the distribution and delivers to the bucket", () => {
    t.hasResourceProperties("AWS::Logs::DeliverySource", { LogType: "ACCESS_LOGS", ResourceArn: ARN });
    t.hasResourceProperties("AWS::Logs::DeliveryDestination", { DeliveryDestinationType: "S3", OutputFormat: "w3c" });
    t.resourceCountIs("AWS::Logs::Delivery", 1);
  });

  it("keeps only the seven fields A14 needs (no query string, cookie, referer or x-forwarded-for)", () => {
    expect([...LOG_FIELDS]).toEqual(["timestamp", "c-ip", "cs(User-Agent)", "cs-uri-stem", "sc-status", "x-edge-result-type", "x-edge-location"]);
    t.hasResourceProperties("AWS::Logs::Delivery", { RecordFields: [...LOG_FIELDS] });
    for (const f of ["cs-uri-query", "cs(Cookie)", "cs(Referer)", "x-forwarded-for"]) expect(json).not.toContain(f);
  });

  it("exports the bucket name and ARN, and creates no IAM role or user", () => {
    t.hasOutput("LogsBucketName", {});
    t.hasOutput("LogsBucketArn", {});
    t.resourceCountIs("AWS::IAM::Role", 0);
    t.resourceCountIs("AWS::IAM::User", 0);
  });

  it("rejects a malformed distribution ARN, and uses a deploy-failing placeholder when none is given", () => {
    expect(() => new LogsStack(new App(), "X", { env, distributionArn: "not-an-arn" })).toThrow(/distribution ARN/);
    const bare = buildApp(new App({ context: { imageTag: "abc123" } }), env).logs;
    expect(JSON.stringify(Template.fromStack(bare).toJSON())).toContain(UNSET_DISTRIBUTION_ARN);
  });

  it("has a $5 monthly S3-only cost budget that emails at 80% actual and 100% forecast", () => {
    t.resourceCountIs("AWS::Budgets::Budget", 1);
    t.hasResourceProperties("AWS::Budgets::Budget", {
      Budget: {
        BudgetType: "COST",
        TimeUnit: "MONTHLY",
        BudgetLimit: { Amount: 5, Unit: "USD" },
        CostFilters: { Service: ["Amazon Simple Storage Service"] },
      },
      NotificationsWithSubscribers: [
        {
          Notification: { NotificationType: "ACTUAL", ComparisonOperator: "GREATER_THAN", Threshold: 80, ThresholdType: "PERCENTAGE" },
          Subscribers: [{ SubscriptionType: "EMAIL", Address: EMAIL }],
        },
        {
          Notification: { NotificationType: "FORECASTED", ComparisonOperator: "GREATER_THAN", Threshold: 100, ThresholdType: "PERCENTAGE" },
          Subscribers: [{ SubscriptionType: "EMAIL", Address: EMAIL }],
        },
      ],
    });
  });

  it("refuses a real distribution ARN without a valid alert email, but synths the placeholder without one", () => {
    const base = { env, distributionArn: ARN };
    expect(() => new LogsStack(new App(), "A", base)).toThrow(/alertEmail/);
    expect(() => new LogsStack(new App(), "B", { ...base, alertEmail: "not-an-email" })).toThrow(/alertEmail/);
    expect(() => new LogsStack(new App(), "C", { env })).not.toThrow();
    expect(() => buildApp(new App({ context: { imageTag: "abc123", distributionArn: ARN } }), env)).toThrow(/alertEmail/);
  });
});
