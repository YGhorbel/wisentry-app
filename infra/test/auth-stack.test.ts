import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { buildApp } from "../lib/app.js";
import { BaseStack } from "../lib/base-stack.js";
import { DnsStack } from "../lib/dns-stack.js";
import { AUTH_CALLBACK_URLS } from "../lib/auth-stack.js";
import { WebStack } from "../lib/web-stack.js";

const env = { account: "123456789012", region: "us-east-1" };
const { auth, base, web } = buildApp(new App({ context: { imageTag: "abc123" } }), env);
const t = Template.fromStack(auth);

describe("AuthStack", () => {
  it("is standalone: it imports nothing, and the live stacks are identical with and without it", () => {
    expect(JSON.stringify(t.toJSON())).not.toContain("Fn::ImportValue");
    const app = new App({ context: { imageTag: "abc123" } });
    const dns = new DnsStack(app, "WisentryDns", { env });
    const oldBase = new BaseStack(app, "WisentryBase", { env });
    const oldWeb = new WebStack(app, "WisentryWeb", { env, base: oldBase, zone: dns.zone, imageTag: "abc123" });
    expect(Template.fromStack(base).toJSON()).toEqual(Template.fromStack(oldBase).toJSON());
    expect(Template.fromStack(web).toJSON()).toEqual(Template.fromStack(oldWeb).toJSON());
  });
  it("has one user pool with email sign-in, a strong password and delete protection, and keeps its users if the stack goes", () => {
    t.resourceCountIs("AWS::Cognito::UserPool", 1);
    t.hasResourceProperties("AWS::Cognito::UserPool", { UsernameAttributes: ["email"], AutoVerifiedAttributes: ["email"], DeletionProtection: "ACTIVE", Policies: { PasswordPolicy: Match.objectLike({ MinimumLength: 12 }) } });
    t.hasResource("AWS::Cognito::UserPool", { DeletionPolicy: "Retain", UpdateReplacePolicy: "Retain" });
  });
  it("has one public app client: authorization code flow only, no secret, no password flow, our own callback addresses", () => {
    t.hasResourceProperties("AWS::Cognito::UserPoolClient", {
      GenerateSecret: false, AllowedOAuthFlows: ["code"], AllowedOAuthFlowsUserPoolClient: true, AllowedOAuthScopes: Match.arrayWith(["openid", "email"]),
      CallbackURLs: [...AUTH_CALLBACK_URLS], SupportedIdentityProviders: ["COGNITO"], PreventUserExistenceErrors: "ENABLED", EnableTokenRevocation: true,
    });
    const client = Object.values(t.findResources("AWS::Cognito::UserPoolClient"))[0]!.Properties as { ExplicitAuthFlows?: string[] };
    expect(client.ExplicitAuthFlows ?? []).not.toContain("ALLOW_USER_PASSWORD_AUTH");
  });
  it("creates no cost beyond Cognito itself (no NAT, no instances, no secrets) and no wildcard IAM", () => {
    for (const type of ["AWS::EC2::NatGateway", "AWS::ECS::Service", "AWS::SecretsManager::Secret", "AWS::IAM::Role"]) t.resourceCountIs(type, 0);
  });
  it("outputs the three values the web app needs", () => {
    expect(Object.keys(t.toJSON().Outputs).sort()).toEqual(["ClientId", "HostedDomain", "Issuer"]);
  });
});
