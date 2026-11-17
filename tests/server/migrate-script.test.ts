// @vitest-environment node
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const run = (env: Record<string, string>) =>
  spawnSync("node", ["scripts/migrate.mjs"], { env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", ...env }, encoding: "utf8", timeout: 60_000 });

describe("scripts/migrate.mjs", () => {
  it("stops with a clear message naming the missing settings", () => {
    const r = run({});
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("DB_CLUSTER_ARN");
    expect(r.stderr).toContain("DB_SECRET_ARN");
  }, 30_000);

  it("prints the real error when the database cannot be reached, instead of exiting silently", () => {
    const r = run({
      DB_CLUSTER_ARN: "arn:aws:rds:us-east-1:111111111111:cluster:fake",
      DB_SECRET_ARN: "arn:aws:secretsmanager:us-east-1:111111111111:secret:fake",
      AWS_ACCESS_KEY_ID: "x",
      AWS_SECRET_ACCESS_KEY: "x",
      AWS_REGION: "us-east-1",
      // Closed local port: fails at once, no real network, no SDK retries.
      AWS_ENDPOINT_URL: "http://127.0.0.1:1",
      AWS_MAX_ATTEMPTS: "1",
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Migration failed:/);
    expect(r.stderr.length).toBeGreaterThan(30);
  }, 30_000); // spawns node and loads the AWS SDK: slow when the whole suite runs in parallel
});
