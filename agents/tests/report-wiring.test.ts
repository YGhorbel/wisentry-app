import { describe, expect, it } from "vitest";
import type pg from "pg";
import { createRealReportRoutes } from "../src/report/real";

const pool = {} as pg.Pool;
const on = { REPORTS_ENABLED: "1", MODEL_STRONG: "bedrock/anthropic.claude-sonnet-x" };
const make = (env: Record<string, string>) => createRealReportRoutes({ pool, internalToken: "t".repeat(32), env });

describe("report wiring", () => {
  it("registers nothing unless REPORTS_ENABLED=1", () => {
    expect(make({})).toBeUndefined();
    expect(make({ MODEL_STRONG: "bedrock/anthropic.claude-sonnet-x" })).toBeUndefined();
  });
  it("stops at boot when the read-through shares a family with a writer or the Verifier", () => {
    expect(() => make({ REPORTS_ENABLED: "1" })).toThrow(/different family/); // default strong tier is Nova Pro, same family as the cheap tier
    expect(() => make({ ...on, MODEL_STRONG: "bedrock/deepseek.v3.2" })).toThrow(/different/);
  });
  it("refuses a live gap-fill source in v1 and replay in production", () => {
    expect(() => make({ ...on, GAPFILL_SOURCE: "linkup" })).toThrow(/only "replay"/);
    expect(() => make({ ...on, GAPFILL_SOURCE: "replay", DEPLOY_ENV: "production" })).toThrow(/development only/);
  });
});
