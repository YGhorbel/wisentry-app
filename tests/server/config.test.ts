// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readWaitlistConfig } from "@/server/config";

const full = {
  DB_CLUSTER_ARN: "arn:aws:rds:us-east-1:123:cluster:wisentry",
  DB_SECRET_ARN: "arn:aws:secretsmanager:us-east-1:123:secret:db",
  DB_NAME: "wisentry",
  AWS_REGION: "us-east-1",
  SES_FROM: "Wisentry <hello@wisentry.us>",
  SES_REPLY_TO: "yassineghorbel877@gmail.com",
  SLACK_WEBHOOK_URL: "https://hooks.slack.com/services/T/B/x",
  TURNSTILE_SECRET_KEY: "secret",
  IP_HASH_SALT: "salt",
};

describe("readWaitlistConfig", () => {
  it("returns the config when every variable is set", () => {
    const c = readWaitlistConfig(full);
    expect(c?.db.resourceArn).toBe(full.DB_CLUSTER_ARN);
    expect(c?.ses).toEqual({ region: "us-east-1", from: full.SES_FROM, replyTo: full.SES_REPLY_TO });
    expect(c?.slackWebhookUrl).toBe(full.SLACK_WEBHOOK_URL);
  });

  it("returns null in dev when nothing is set", () => {
    expect(readWaitlistConfig({})).toBeNull();
  });

  it("throws in production when a variable is missing, naming it", () => {
    const env: Record<string, string> = { ...full, DEPLOY_ENV: "production" };
    delete env.TURNSTILE_SECRET_KEY;
    expect(() => readWaitlistConfig(env)).toThrow(/TURNSTILE_SECRET_KEY/);
    expect(() => readWaitlistConfig({ DEPLOY_ENV: "production" })).toThrow(/DB_CLUSTER_ARN/);
  });

  it("throws on a Slack webhook that is not a hooks.slack.com URL", () => {
    expect(() => readWaitlistConfig({ ...full, SLACK_WEBHOOK_URL: "https://evil.example/hook" })).toThrow(/SLACK_WEBHOOK_URL/);
  });

  it("throws on a partial config outside production too", () => {
    expect(() => readWaitlistConfig({ DB_CLUSTER_ARN: full.DB_CLUSTER_ARN })).toThrow(/DB_SECRET_ARN/);
  });
});
