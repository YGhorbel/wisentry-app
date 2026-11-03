import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { buildApp } from "../lib/app.js";

const env = { account: "123456789012", region: "us-east-1" };
const { base, web, dns } = buildApp(new App({ context: { imageTag: "abc123" } }), env);
const baseT = Template.fromStack(base);
const webT = Template.fromStack(web);
const dnsT = Template.fromStack(dns);

describe("DnsStack", () => {
  it("creates the wisentry.us hosted zone and outputs its nameservers", () => {
    dnsT.hasResourceProperties("AWS::Route53::HostedZone", { Name: "wisentry.us." });
    expect(Object.keys(dnsT.findOutputs("*")).some((k) => /NameServers/.test(k))).toBe(true);
  });
});

describe("BaseStack", () => {
  it("runs Aurora Serverless v2 that scales to zero, with the Data API on", () => {
    baseT.hasResourceProperties("AWS::RDS::DBCluster", {
      Engine: "aurora-postgresql",
      EnableHttpEndpoint: true,
      ServerlessV2ScalingConfiguration: Match.objectLike({ MinCapacity: 0, MaxCapacity: 2 }),
      DeletionProtection: true,
      DatabaseName: "wisentry",
    });
  });

  it("outputs what the runbook and GitHub need", () => {
    const keys = Object.keys(baseT.findOutputs("*")).join(" ");
    for (const k of ["DbClusterArn", "DbSecretArn", "AppSecretArn", "RepoUri", "DeployRoleArn"]) expect(keys).toContain(k);
  });

  it("has no NAT gateway", () => {
    baseT.resourceCountIs("AWS::EC2::NatGateway", 0);
  });

  it("trusts only main of Wisentry/wisentry-app for CI, by GitHub's permanent ID-based subject", () => {
    baseT.hasResourceProperties("AWS::IAM::Role", {
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Condition: Match.objectLike({
              StringEquals: Match.objectLike({
                "token.actions.githubusercontent.com:sub": "repo:Wisentry@347864243/wisentry-app@1437614038:ref:refs/heads/main",
                "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
              }),
            }),
          }),
        ]),
      }),
    });
  });
});

describe("WebStack", () => {
  it("serves exactly wisentry.us and www.wisentry.us through CloudFront", () => {
    webT.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({ Aliases: ["wisentry.us", "www.wisentry.us"] }),
    });
  });

  it("only lets CloudFront reach the load balancer", () => {
    const groups = webT.findResources("AWS::EC2::SecurityGroup");
    const ingress = JSON.stringify(
      Object.values(groups).map((g) => (g as { Properties: { SecurityGroupIngress?: unknown } }).Properties.SecurityGroupIngress),
    );
    expect(ingress).not.toContain("0.0.0.0/0");
    expect(ingress).not.toContain("::/0");
  });

  it("runs the tagged image with the waitlist env vars", () => {
    const td = JSON.stringify(webT.findResources("AWS::ECS::TaskDefinition"));
    expect(td).toContain(":abc123");
    for (const name of ["DB_CLUSTER_ARN", "DB_SECRET_ARN", "DB_NAME", "AWS_REGION", "SES_FROM", "SES_REPLY_TO",
      "SLACK_WEBHOOK_URL", "TURNSTILE_SECRET_KEY", "IP_HASH_SALT", "DEPLOY_ENV"]) {
      expect(td).toContain(`"${name}"`);
    }
    expect(td).toContain("Wisentry <hello@wisentry.us>");
    expect(td).toContain("yassineghorbel877@gmail.com");
  });

  it("never grants rds-data, ses or secretsmanager on every resource", () => {
    const policies = webT.findResources("AWS::IAM::Policy");
    for (const p of Object.values(policies)) {
      const statements = (p as { Properties: { PolicyDocument: { Statement: { Action: string | string[]; Resource: unknown }[] } } })
        .Properties.PolicyDocument.Statement;
      for (const s of statements) {
        const actions = ([] as string[]).concat(s.Action);
        if (actions.some((a) => /^(rds-data|ses|secretsmanager):/.test(a))) expect(s.Resource).not.toBe("*");
      }
    }
  });

  it("sets up SES for the domain with DKIM and a DMARC record that exposes no personal address", () => {
    webT.hasResourceProperties("AWS::SES::EmailIdentity", { EmailIdentity: "wisentry.us" });
    webT.hasResourceProperties("AWS::Route53::RecordSet", { Name: "_dmarc.wisentry.us.", Type: "TXT" });
    const dmarc = JSON.stringify(webT.findResources("AWS::Route53::RecordSet", { Properties: { Name: "_dmarc.wisentry.us." } }));
    expect(dmarc).not.toContain("gmail");
  });

  it("origin certificate covers the forwarded public Host, so CloudFront's TLS check passes", () => {
    webT.hasResourceProperties("AWS::CertificateManager::Certificate", {
      DomainName: "origin.wisentry.us",
      SubjectAlternativeNames: Match.arrayWith(["wisentry.us", "www.wisentry.us"]),
    });
  });

  it("gives the origin 60 s to answer, enough for an Aurora wake-up", () => {
    const dist = JSON.stringify(webT.findResources("AWS::CloudFront::Distribution"));
    expect(dist).toContain('"OriginReadTimeout":60');
  });
});
