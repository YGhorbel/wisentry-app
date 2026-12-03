import { Mastra } from "@mastra/core/mastra";
import type { Agent } from "@mastra/core/agent";
import { InMemoryStore } from "@mastra/core/storage";
import { describe, expect, it, vi } from "vitest";
import { emptyBrief } from "../src/brief/schema";
import { memoryLedgerStore } from "../src/ledger/store";
import { createBudget, DEFAULT_BUDGET } from "../src/listener/budget";
import { memoryListenerStore } from "../src/listener/store";
import type { InsightAgents } from "../src/insights/agents";
import { runMode } from "../src/insights/run";
import { memoryInsightStore } from "../src/insights/store";
import { CLASS_TOOLS_KEY, createInsightTools } from "../src/insights/tools";
import { createInsightWorkflows, type InsightResult, type InsightWorkflowDeps } from "../src/insights/workflows";
import { buildRegistry } from "../src/registry";
import { REASONS, isReasonId } from "../src/reasons";
import type { RunRecordDeps } from "../src/harness/run-record";
import { memoryRunStore } from "../src/harness/store-memory";
import { createRunClassResolver, packRefFor, type RunClassResolver } from "../src/registry/classes/run-class";
import type { BusinessClass } from "../src/registry/classes/schema";
import { NARROW_PACKS, classReader } from "./helpers/class-packs";
import { ctxFor, rid, scriptedJudge } from "./helpers/insight-fakes";

/** C3 of ADR #179: the explore agent gets only the tools its project's class pack allows. A fake agent records its options; no model. */
const registry = buildRegistry({ readFile: () => { throw new Error("no file"); } });
const NOW = new Date("2026-11-11T07:00:00Z");
const brief = async (p: string) => emptyBrief({ projectId: p, createdBy: "site" });
const run = (tool: unknown, input: unknown, ctx: unknown) => (tool as { execute: (i: unknown, c: unknown) => Promise<any> }).execute(input, ctx);

/** An agent whose generate records its options and answers with no claims. */
function fakeAgent() {
  const generate = vi.fn(async (_prompt: string, _opts: Record<string, unknown>) => ({ object: { claims: [] }, steps: [], usage: {} }));
  return { generate };
}
const optsOf = (a: ReturnType<typeof fakeAgent>) => a.generate.mock.calls[0][1] as { activeTools?: string[]; requestContext: { get(k: string): unknown } };

describe("insight tools outside the pack", () => {
  const tools = createInsightTools({ ledger: memoryLedgerStore(), listener: memoryListenerStore(), briefs: { latest: brief }, budget: createBudget({ ...DEFAULT_BUDGET }) });
  it("a tool the run's pack excludes answers not_in_pack; an allowed one works", async () => {
    const ctx = ctxFor(`test-insight-class-${rid()}`);
    ctx.requestContext.set(CLASS_TOOLS_KEY, new Set(["searchEvidence", "getBrief"]));
    expect(await run(tools.getSignals, { limit: 5 }, ctx)).toEqual({ error: "not_in_pack" });
    expect(await run(tools.getBrief, {}, ctx)).toHaveProperty("brief");
  });
  it("without a class set (tests, older callers) every tool works", async () => {
    expect(await run(tools.getSignals, { limit: 5 }, ctxFor(`test-insight-class-${rid()}`))).toHaveProperty("items");
  });
});

describe("runMode tools", () => {
  const base = { runId: "r1", mode: "explore" as const, prompt: "p", budget: createBudget({ ...DEFAULT_BUDGET }) };
  const deps = (a: ReturnType<typeof fakeAgent>) => ({ ledger: memoryLedgerStore(), judge: scriptedJudge(), clock: () => NOW, agents: { explore: a } as unknown as InsightAgents });
  it("tools become activeTools and the guard set in the request context", async () => {
    const a = fakeAgent();
    await runMode(deps(a), { ...base, projectId: "p1", tools: ["searchEvidence", "getBrief"] });
    const o = optsOf(a);
    expect(o.activeTools).toEqual(["searchEvidence", "getBrief"]);
    expect([...(o.requestContext.get(CLASS_TOOLS_KEY) as Set<string>)]).toEqual(["searchEvidence", "getBrief"]);
  });
  it("no tools option leaves the agent's tools as they are", async () => {
    const a = fakeAgent();
    await runMode(deps(a), { ...base, projectId: "p1" });
    expect(optsOf(a)).not.toHaveProperty("activeTools");
    expect(optsOf(a).requestContext.get(CLASS_TOOLS_KEY)).toBeUndefined();
  });
});

async function explore(classes: RunClassResolver, p: string, o: { rec?: RunRecordDeps; beforeResume?: () => void } = {}) {
  const a = fakeAgent();
  const ledger = memoryLedgerStore(), insights = memoryInsightStore();
  const deps: InsightWorkflowDeps = {
    ledger, listener: memoryListenerStore(), insights, briefs: { latest: brief }, judge: scriptedJudge(), clock: () => NOW,
    agents: { explore: a, segments: fakeAgent(), objections: fakeAgent() } as unknown as InsightAgents,
    labeller: {} as Agent, miner: {} as Agent,
    caps: () => ({ itemCap: 150, maxClusters: 8, budget: { ...DEFAULT_BUDGET } }),
    classes, runType: "internal_test",
  };
  const mastra = new Mastra({ workflows: { insightExplore: createInsightWorkflows(deps, o.rec).insightExplore }, storage: new InMemoryStore() });
  const wf = await mastra.getWorkflow("insightExplore").createRun();
  expect((await wf.start({ inputData: { projectId: p } })).status).toBe("suspended");
  o.beforeResume?.();
  const r = await wf.resume({ step: "quote", resumeData: { approve: true } });
  if (r.status !== "success") throw new Error(`workflow ${r.status}`);
  return { a, result: (r as { result: InsightResult }).result, insights };
}
const resolverFor = (p: string, cls: BusinessClass | null) => createRunClassResolver({ projects: classReader({ [p]: cls }), entries: registry, packs: NARROW_PACKS });

describe("explore class filter", () => {
  it("a b2b project's explore agent never gets a tool its pack excludes", async () => {
    const p = `test-insight-class-${rid()}`;
    const { a, result } = await explore(resolverFor(p, "b2b"), p);
    expect(optsOf(a).activeTools).toEqual(["searchEvidence", "getBrief"]);
    expect(result.counts.not_in_pack).toBe(1);
    expect(result.counts["not_in_pack@getSignals"]).toBe(1);
  });
  it("a null class gets what a b2c project gets: all three tools", async () => {
    const p = `test-insight-class-${rid()}`, q = `test-insight-class-${rid()}`;
    const n = await explore(resolverFor(p, null), p), c = await explore(resolverFor(q, "b2c"), q);
    expect(optsOf(n.a).activeTools).toEqual(["searchEvidence", "getSignals", "getBrief"]);
    expect(optsOf(n.a).activeTools).toEqual(optsOf(c.a).activeTools);
    expect(n.result.counts.not_in_pack).toBeUndefined();
  });
  it("a pack with no insight tool cancels the run before any model call", async () => {
    const p = `test-insight-class-${rid()}`;
    const { a, result, insights } = await explore(async () => ({ cls: "b2b", packRef: "b2b@test", allowed: new Set<string>() }), p);
    expect(a.generate).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: "cancelled", stopReason: "not_in_pack", calls: 0 });
    expect((await insights.getRun(p, result.runId))?.status).toBe("cancelled");
  });
  it("C4: a run approved after a class change keeps the pack ref it started under", async () => {
    const p = `test-insight-class-${rid()}`;
    const classes: Record<string, BusinessClass | null> = { [p]: "b2b" };
    const projects = classReader(classes);
    const store = memoryRunStore();
    const rec: RunRecordDeps = { store, clock: () => NOW, packRef: (id, kind) => packRefFor({ projects }, id, kind, NARROW_PACKS) };
    const resolve = createRunClassResolver({ projects, entries: registry, packs: NARROW_PACKS });
    const { a, result } = await explore(resolve, p, { rec, beforeResume: () => { classes[p] = "b2c"; } });
    expect(optsOf(a).activeTools).toEqual(["searchEvidence", "getBrief"]); // b2b's tools, not b2c's
    expect(result.counts["not_in_pack@getSignals"]).toBe(1);
  });
  it("C4: without a stored ref (no run record) the run reads the class as it is now", async () => {
    const p = `test-insight-class-${rid()}`;
    const classes: Record<string, BusinessClass | null> = { [p]: "b2b" };
    const resolve = createRunClassResolver({ projects: classReader(classes), entries: registry, packs: NARROW_PACKS });
    const { a } = await explore(resolve, p, { beforeResume: () => { classes[p] = "b2c"; } });
    expect(optsOf(a).activeTools).toEqual(["searchEvidence", "getSignals", "getBrief"]);
  });
  it("C5: a run resumed under a pack version the code no longer has fails as pack_stale, a readable reason, with no model call", async () => {
    const p = `test-insight-class-${rid()}`;
    const projects = classReader({ [p]: "b2b" });
    const store = memoryRunStore();
    const rec: RunRecordDeps = { store, clock: () => NOW, packRef: (id, kind) => packRefFor({ projects }, id, kind, NARROW_PACKS) }; // starts under b2b@1
    const bumped = { ...NARROW_PACKS, b2b: { ...NARROW_PACKS.b2b, version: 2 } }; // the code moved on to b2b@2 before the approval
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { a, result, insights } = await explore(createRunClassResolver({ projects, entries: registry, packs: bumped }), p, { rec });
    expect(a.generate).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: "failed", stopReason: "pack_stale", calls: 0 });
    expect((await insights.getRun(p, result.runId))?.stopReason).toBe("pack_stale");
    expect(isReasonId("pack_stale")).toBe(true);
    expect(REASONS.find((r) => r.id === "pack_stale")?.label).toBe("Class pack changed");
    expect(warn.mock.calls.map((c) => String(c[0])).join("")).not.toContain(p); // the log line carries the code, not the project
    warn.mockRestore();
  });
  it("a class read that fails fails the run with no model call (fail closed)", async () => {
    const p = `test-insight-class-${rid()}`;
    const { a, result } = await explore(async () => { throw new Error("db down"); }, p);
    expect(a.generate).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: "failed", calls: 0 });
  });
});
