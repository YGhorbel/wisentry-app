import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { buildApp } from "../lib/app.js";
import { BaseStack } from "../lib/base-stack.js";
import { DnsStack } from "../lib/dns-stack.js";
import { BEDROCK_MODELS, CLAUDE_EXTRA, CLAUDE_MODEL, CLAUDE_PROFILE, CLAUDE_ROUTING_REGIONS, ENGINE_KEYS } from "../lib/eval-stack.js";
import { WebStack } from "../lib/web-stack.js";

const env = { account: "123456789012", region: "us-east-1" };
const { evals, base, web } = buildApp(new App({ context: { imageTag: "abc123" } }), env);
const t = Template.fromStack(evals);
const json = JSON.stringify(t.toJSON());

describe("EvalStack", () => {
  it("is standalone: it imports nothing, and the live stacks are identical with and without it", () => {
    expect(json).not.toContain("Fn::ImportValue");
    // The live stacks built exactly as before the eval stack existed.
    const app = new App({ context: { imageTag: "abc123" } });
    const dns = new DnsStack(app, "WisentryDns", { env });
    const oldBase = new BaseStack(app, "WisentryBase", { env });
    const oldWeb = new WebStack(app, "WisentryWeb", { env, base: oldBase, zone: dns.zone, imageTag: "abc123" });
    expect(Template.fromStack(base).toJSON()).toEqual(Template.fromStack(oldBase).toJSON());
    expect(Template.fromStack(web).toJSON()).toEqual(Template.fromStack(oldWeb).toJSON());
  });

  it("has public subnets only, no NAT gateway, and a security group with no inbound rule", () => {
    t.resourceCountIs("AWS::EC2::NatGateway", 0);
    t.resourceCountIs("AWS::EC2::Subnet", 2);
    t.hasResourceProperties("AWS::EC2::SecurityGroup", { SecurityGroupIngress: Match.absent() });
  });

  it("lets the task role call exactly our Bedrock models and nothing else on Bedrock", () => {
    const policies = t.findResources("AWS::IAM::Policy");
    const statements = Object.values(policies).flatMap((p) => (p as { Properties: { PolicyDocument: { Statement: Array<{ Action: string | string[]; Resource: unknown }> } } }).Properties.PolicyDocument.Statement);
    const bedrock = statements.filter((s) => [s.Action].flat().some((a) => a.startsWith("bedrock:")));
    expect(bedrock).toHaveLength(1);
    expect([bedrock[0].Action].flat().sort()).toEqual(["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"]);
    const resources = JSON.stringify(bedrock[0].Resource);
    for (const m of BEDROCK_MODELS) expect(resources).toContain(`foundation-model/${m}`);
    expect(resources).toContain(`inference-profile/${CLAUDE_PROFILE}`);
    for (const r of CLAUDE_ROUTING_REGIONS) expect(resources).toContain(`arn:aws:bedrock:${r}::foundation-model/${CLAUDE_MODEL}`);
    for (const c of CLAUDE_EXTRA) {
      expect(resources).toContain(`inference-profile/${c.profile}`);
      for (const r of CLAUDE_ROUTING_REGIONS) expect(resources).toContain(`arn:aws:bedrock:${r}::foundation-model/${c.model}`);
    }
    expect(resources).not.toContain("*");
  });

  it("runs a 1 vCPU / 2 GB task that reads keys from Secrets Manager and never gets AWS keys in its environment", () => {
    t.hasResourceProperties("AWS::ECS::TaskDefinition", { Family: "wisentry-eval", Cpu: "1024", Memory: "2048" });
    const td = Object.values(t.findResources("AWS::ECS::TaskDefinition"))[0] as { Properties: { ContainerDefinitions: Array<{ Environment: Array<{ Name: string }>; Secrets: Array<{ Name: string }> }> } };
    const c = td.Properties.ContainerDefinitions[0];
    const names = c.Environment.map((e) => e.Name);
    expect(names).toEqual(expect.arrayContaining(["AWS_REGION", "EVAL_BUCKET"]));
    expect(names.some((n) => /AWS_(ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN|PROFILE)/.test(n))).toBe(false);
    expect(c.Secrets.map((s) => s.Name).sort()).toEqual([...ENGINE_KEYS].sort());
    t.resourceCountIs("AWS::ECS::Service", 0); // one-off tasks only
  });

  it("keeps results private, encrypted, TLS only, for 30 days", () => {
    t.hasResourceProperties("AWS::S3::Bucket", {
      PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
      LifecycleConfiguration: { Rules: [Match.objectLike({ ExpirationInDays: 30, Status: "Enabled" })] },
    });
    t.hasResourceProperties("AWS::S3::BucketPolicy", {
      PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({ Effect: "Deny", Condition: { Bool: { "aws:SecureTransport": "false" } } })]) },
    });
  });

  it("has its own private image repository and a log group kept one month", () => {
    t.hasResourceProperties("AWS::ECR::Repository", { RepositoryName: "wisentry-agents-eval", ImageScanningConfiguration: { ScanOnPush: true } });
    t.hasResourceProperties("AWS::Logs::LogGroup", { LogGroupName: "/wisentry/eval", RetentionInDays: 30 });
  });
});
