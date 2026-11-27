import { describe, expect, it } from "vitest";
import { memoryPageCache } from "../src/brief/cache";
import { missing, type Extraction } from "../src/brief/schema";
import { createBriefService, memoryBriefStore } from "../src/brief/service";
import { createBriefFromSiteWorkflow, type BriefDeps, type BriefFromSiteResult } from "../src/brief/workflow";
import { memorySpendStore } from "../src/spend/store";

const body = "Acme Pets makes healthy dog treats for busy owners. We help dog owners who struggle to find healthy snacks. " + "Our treats use real chicken and no fillers. ".repeat(10);
const html = `<html lang="en"><head><title>Acme Pets</title></head><body><h1>Acme Pets</h1><p>${body}</p></body></html>`;
const ex = (): Extraction => ({
  product: { status: "observed", value: "Acme Pets", quote: "Acme Pets makes healthy dog treats", confidence: 0.9 },
  oneLiner: missing(), audience: { status: "observed", value: "busy dog owners", quote: "healthy dog treats for busy owners" },
  problem: missing(), competitors: missing(), keywords: missing(), countries: missing(),
});
const T0 = new Date("2026-11-17T10:00:00Z");

function setup(caps = { projectUsd: 5, totalUsd: 50 }, extractTokens = 1000) {
  const store = memorySpendStore();
  const calls = { extract: 0, suggest: 0 };
  const deps: BriefDeps = {
    fetchPage: async (u) => ({ ok: true, finalUrl: u, status: 200, html }),
    cache: memoryPageCache(),
    extract: async () => (calls.extract++, { kind: "ok", extraction: ex(), usage: { inputTokens: extractTokens, outputTokens: 200 } }),
    suggest: async () => (calls.suggest++, { kind: "ok", suggestions: { targetCommunities: ["r/dogs"], keywords: ["dog treats"], negativeKeywords: [] }, usage: { inputTokens: 300, outputTokens: 100 } }),
    service: createBriefService(memoryBriefStore()),
    now: () => T0,
    models: { extractor: "bedrock/mistral.mistral-large-3-675b-instruct", detector: "bedrock/x", suggester: "bedrock/deepseek.v3.2" },
    spend: { store, clock: () => T0, caps },
  };
  const wf = createBriefFromSiteWorkflow(deps);
  const run = async (runId?: string): Promise<BriefFromSiteResult> => {
    const r = await (await wf.createRun(runId ? { runId } : {})).start({ inputData: { projectId: "p1", url: "https://acme.test/" } });
    if (r.status !== "success") throw new Error(`workflow ${r.status}`);
    return r.result as BriefFromSiteResult;
  };
  return { store, calls, run };
}
const overCap = (store: ReturnType<typeof memorySpendStore>) => store.append({ projectId: "p1", runKind: "report", runId: "old", kind: "paid", inputTokens: 0, outputTokens: 0, usd: 4.99, at: T0 });

describe("the Brief extractor and suggester are charged to the monthly record", () => {
  it("charges the extractor and the suggester, each at its own model, ids and numbers only", async () => {
    const { store, run } = setup();
    const r = await run();
    expect(r.status).toBe("brief");
    const ev = await store.events("p1");
    expect(ev.map((e) => [e.runKind, e.modelId, e.inputTokens])).toEqual([["brief_extract", "bedrock/mistral.mistral-large-3-675b-instruct", 1000], ["brief_suggest", "bedrock/deepseek.v3.2", 300]]);
    expect(await store.monthSpend("p1", "2026-11")).toBeGreaterThan(0);
    expect(JSON.stringify(ev)).not.toContain("Acme");
  });
  it("over the monthly limit the extractor is not called and the founder is asked to describe the product", async () => {
    const { store, run, calls } = setup();
    await overCap(store);
    const r = await run();
    expect(calls.extract).toBe(0);
    expect(r.status).toBe("needs_description");
    expect(r.metrics.failureCause).toBe("monthly_cap");
  });
  it("when only the suggester no longer fits, the Brief is still returned without suggestions", async () => {
    const { store, run, calls } = setup({ projectUsd: 0.2, totalUsd: 50 }, 300_000);
    // room for the extractor's hold (0.10) but not for a second hold once its real (large) cost has been charged
    await store.append({ projectId: "p1", runKind: "report", runId: "old", kind: "paid", inputTokens: 0, outputTokens: 0, usd: 0.099, at: T0 });
    const r = await run();
    expect(calls.suggest).toBe(0);
    expect(r.status).toBe("brief");
    expect(r.metrics.failureCause).toBe("suggest:monthly_cap");
  });
  it("H18: the extractor and suggester events carry the Mastra runId as wfRunId", async () => {
    const { store, run } = setup();
    expect((await run("wf-brief-1")).status).toBe("brief");
    const ev = await store.events("p1");
    expect(ev.map((e) => [e.runKind, e.wfRunId])).toEqual([["brief_extract", "wf-brief-1"], ["brief_suggest", "wf-brief-1"]]);
  });
});
