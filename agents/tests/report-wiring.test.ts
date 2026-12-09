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
    expect(() => make({ REPORTS_ENABLED: "1", MODEL_STRONG: "bedrock/amazon.nova-pro-v1:0" })).toThrow(/different family/); // Nova Pro is the cheap tier's family
    expect(() => make({ ...on, MODEL_STRONG: "bedrock/mistral.mistral-large-3-675b-instruct" })).toThrow(/different/);
  });
  it("returns the routes and the reportRun workflow, which never restarts at boot (H18)", () => {
    const r = make(on);
    expect(r?.routes.length).toBeGreaterThan(0);
    expect(r?.workflow.id).toBe("reportRun");
    expect(r?.workflow.options.autoRestartActiveRuns).toBe(false);
  });
  it("refuses a live gap-fill source in v1 and replay in production", () => {
    expect(() => make({ ...on, GAPFILL_SOURCE: "linkup" })).toThrow(/only "replay"/);
    expect(() => make({ ...on, GAPFILL_SOURCE: "replay", DEPLOY_ENV: "production" })).toThrow(/development only/);
  });
});
