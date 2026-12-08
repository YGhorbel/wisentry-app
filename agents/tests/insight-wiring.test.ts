import type pg from "pg";
import { InMemoryStore } from "@mastra/core/storage";
import { describe, expect, it } from "vitest";
import { createRealInsightDeps, hasAwsCredentials } from "../src/insights/real";
import { createInsightWorkflows } from "../src/insights/workflows";
import { capsFromEnv, MODE_CAPS, quoteInsightRun } from "../src/insights/quote";
import { buildMastra } from "../src/mastra/factory";

const pool = {} as pg.Pool; // never queried at construction

describe("insight wiring", () => {
  it("workflows are not built unless INSIGHTS_ENABLED=1", () => {
    expect(createRealInsightDeps({ pool, env: {} })).toBeUndefined();
    expect(createRealInsightDeps({ pool, env: { INSIGHTS_ENABLED: "0" } })).toBeUndefined();
    expect(createRealInsightDeps({ pool, env: { INSIGHTS_ENABLED: "1" } })).toBeDefined();
  });
  it("H21: the spend deps carry the inbox, so a run refused by a cap (insight runs and the monitor, which shares them) opens the cap item", () => {
    expect(createRealInsightDeps({ pool, env: { INSIGHTS_ENABLED: "1" } })!.spend?.inbox).toBeDefined();
  });
  it("C3: the class resolver is passed through when given, and absent otherwise", () => {
    expect(createRealInsightDeps({ pool, env: { INSIGHTS_ENABLED: "1" } })!.classes).toBeUndefined();
    const classes = async () => { throw new Error("unused"); };
    expect(createRealInsightDeps({ pool, classes, env: { INSIGHTS_ENABLED: "1" } })!.classes).toBe(classes);
  });
  it("a verifier from the same family as a claim writer stops the boot", () => {
    expect(() => createRealInsightDeps({ pool, env: { INSIGHTS_ENABLED: "1", MODEL_VERIFIER: "bedrock/moonshotai.kimi-k2.5" } })).toThrow(/different model family/); // the default mid tier is Kimi
  });
  it("aws credentials are read from the standard variables only", () => {
    expect(hasAwsCredentials({})).toBe(false);
    expect(hasAwsCredentials({ AWS_ACCESS_KEY_ID: "x" })).toBe(false); // a key without its secret cannot be used
    expect(hasAwsCredentials({ AWS_ACCESS_KEY_ID: "x", AWS_SECRET_ACCESS_KEY: "y" })).toBe(true);
    expect(hasAwsCredentials({ AWS_PROFILE: "dev" })).toBe(true);
  });
  it("buildMastra registers the three workflows only when given insights, and agents only when passed", () => {
    const deps = createRealInsightDeps({ pool, env: { INSIGHTS_ENABLED: "1" } })!;
    const base = { storage: new InMemoryStore() as never, model: "bedrock/amazon.nova-lite-v1:0", internalToken: "t" };
    expect(Object.keys(buildMastra(base).listWorkflows())).not.toContain("insightExplore");
    const on = buildMastra({ ...base, insights: { workflows: createInsightWorkflows(deps), agents: {} } });
    expect(Object.keys(on.listWorkflows()).sort()).toEqual(expect.arrayContaining(["insightExplore", "insightObjections", "insightSegments"]));
    expect(Object.keys(on.listAgents())).not.toContain("insightExplore");
  });
});

describe("caps and quote", () => {
  it("INSIGHT_MAX_* override every mode; bad values keep the default", () => {
    const { caps } = capsFromEnv({ INSIGHT_MAX_ITEMS: "10", INSIGHT_MAX_MODEL_CALLS: "bad" });
    expect(caps("segments").itemCap).toBe(10);
    expect(caps("explore").itemCap).toBe(10);
    expect(caps("segments").budget.maxModelCalls).toBe(MODE_CAPS.segments.budget.maxModelCalls);
  });
  it("the quote is numbers only, never above the caps, and null cost without a price", () => {
    const q = quoteInsightRun("segments", MODE_CAPS.segments, 500, true);
    expect(q.candidates).toBe(120);
    expect(q.estModelCalls).toBeLessThanOrEqual(MODE_CAPS.segments.budget.maxModelCalls);
    expect(q.costUsd).toBeNull();
    expect(Object.values(q).every((v) => typeof v === "number" || v === null || typeof v === "string")).toBe(true);
    expect(quoteInsightRun("explore", MODE_CAPS.explore, 10, false, { inPerMTok: 1, outPerMTok: 2 }).costUsd).toBeGreaterThan(0);
    expect(quoteInsightRun("explore", MODE_CAPS.explore, 10, false).estEmbedTexts).toBe(0);
  });
});
