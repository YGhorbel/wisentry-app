import dns from "node:dns";
import net from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { embedPending } from "../src/ledger/embed";
import { newEvidenceId } from "../src/ledger/schema";
import { memoryLedgerStore } from "../src/ledger/store";
import { createBudget, DEFAULT_BUDGET } from "../src/listener/budget";
import { memoryListenerStore } from "../src/listener/store";
import { createInsightAgents } from "../src/insights/agents";
import { createThemeLabeller } from "../src/insights/label";
import { createQuoteMiner } from "../src/insights/quotes";
import { MODE_CAPS } from "../src/insights/quote";
import { memoryInsightStore } from "../src/insights/store";
import { createInsightTools } from "../src/insights/tools";
import { createInsightWorkflows, type InsightResult, type InsightWorkflowDeps } from "../src/insights/workflows";
import { NICHES, goldenBrief, groupsFound, loadGolden, seedGolden, type Niche } from "../fixtures/insights/load";
import { bagOfWordsEmbedder, idsIn, rid, scriptedJudge, scriptedModel } from "./helpers/insight-fakes";

/**
 * Brick 6 exit check, CI form (04-build-order.md 3, brick 6): the three-mode logic on four synthetic golden Briefs with the network blocked,
 * a fake model, a fake embedder and in-memory stores. Two plants must be stopped: an unsupported claim on real evidence ids (the Verifier)
 * and a claim with an invented id (the evidence-id guard).
 */
const NOW = new Date("2026-11-04T12:00:00Z");
const UNSUPPORTED = "PLANTED: ";

beforeAll(() => {
  globalThis.fetch = (() => { throw new Error("network disabled in test"); }) as typeof fetch;
  vi.spyOn(net.Socket.prototype, "connect").mockImplementation(() => { throw new Error("network disabled in test"); });
  vi.spyOn(dns, "lookup").mockImplementation((() => { throw new Error("network disabled in test"); }) as never);
  vi.spyOn(dns.promises, "lookup").mockImplementation((() => Promise.reject(new Error("network disabled in test"))) as never);
});
afterAll(() => vi.restoreAllMocks());

describe("sanity: the network really is blocked", () => {
  it("fetch and sockets throw", async () => {
    expect(() => fetch("http://example.com")).toThrow(/network disabled/);
    expect(() => net.connect(80, "example.com")).toThrow(/network disabled/);
  });
});

type Plant = "none" | "unsupported" | "invented";
async function world(niche: Niche, plant: Plant) {
  const g = loadGolden(niche);
  const p = `test-insight-${rid()}`;
  const other = `test-insight-${rid()}`;
  const ledger = memoryLedgerStore(), listener = memoryListenerStore(), insights = memoryInsightStore();
  const ids = await seedGolden({ ledger, listener }, p, g);
  await seedGolden({ ledger, listener }, other, g); // the same text in another project must never be reachable
  const embedder = bagOfWordsEmbedder();
  await embedPending(ledger, embedder, { projectId: p, model: "m" });
  const claim = (cited: string[], type: string, text: string) => ({ text, claimType: type, evidenceIds: cited.slice(0, 5), strength: "strong", kind: "observed" });
  const gen = scriptedModel((pr) => {
    const type = pr.includes("Task: find objections") ? "objection" : "segment";
    const groups = pr.split('<theme id="').slice(1).filter((b) => !b.startsWith("none")).map(idsIn).filter((x) => x.length);
    const claims = groups.map((cited, i) => claim(cited, type, `Group ${i + 1}: people with this need`));
    if (plant === "unsupported" && groups[0]) claims.push(claim(groups[0], type, UNSUPPORTED + g.planted.unsupportedText));
    if (plant === "invented") claims.push(claim([newEvidenceId()], type, "PLANTED invented id"));
    return JSON.stringify({ claims });
  });
  const labelModel = scriptedModel((pr) => JSON.stringify({ reason: "same topic", label: "Shared need", usedEvidenceIds: idsIn(pr).slice(0, 2) }));
  const mineModel = scriptedModel((pr) => {
    const found = [...pr.matchAll(/<quote id="(ev_[a-z0-9]{20})">\n([^\n]*)\n<\/quote>/g)];
    return JSON.stringify({ picks: found.slice(0, 4).map((m) => ({ evidenceId: m[1], quote: m[2].slice(0, 24) })) });
  });
  const briefs = { latest: async (x: string) => goldenBrief(x, g) };
  const knownIds = ledger.knownIds.bind(ledger);
  const tools = createInsightTools({ ledger, listener, briefs, budget: createBudget({ ...DEFAULT_BUDGET, maxEmbedTexts: 0 }) });
  const judge = scriptedJudge((t) => (t.startsWith("PLANTED") ? "unsupported" : "supported"));
  const deps: InsightWorkflowDeps = {
    ledger, listener, briefs, embedder, insights, judge, clock: () => NOW,
    agents: createInsightAgents(gen.model, { knownIds, tools }),
    labeller: createThemeLabeller(labelModel.model, knownIds),
    miner: createQuoteMiner(mineModel.model, knownIds),
    caps: (m) => MODE_CAPS[m],
  };
  const wf = createInsightWorkflows(deps);
  const run = async (name: "insightSegments" | "insightObjections") => {
    const r = await (await wf[name].createRun()).start({ inputData: { projectId: p } });
    if (r.status !== "success") throw new Error(`workflow ${r.status}`);
    const result = r.result as InsightResult;
    const claims = await ledger.getClaims(p, result.runId);
    const shipped = claims.filter((c) => result && (c.status === "verified" || c.status === "downgraded"));
    return { result, claims, shipped };
  };
  return { g, p, other, ids, ledger, gen, labelModel, mineModel, judge, run, insights };
}

describe.each(NICHES)("golden Brief: %s", (niche) => {
  it("segments: expected segments are found and the planted unsupported claim is stopped", async () => {
    const w = await world(niche, "unsupported");
    const { result, claims, shipped } = await w.run("insightSegments");
    expect(result.status).toBe("done");
    expect(shipped.some((c) => c.text.startsWith("PLANTED"))).toBe(false); // 0 unsupported shipped
    const planted = claims.find((c) => c.text.startsWith("PLANTED"));
    expect(planted?.status).toBe("rejected");
    expect(planted?.reasons).toContain("judge_unsupported");
    const f = groupsFound(w.g.expectedSegments, shipped, w.ids);
    expect(f.missed).toEqual([]);
    expect(result.counts.themes).toBeGreaterThanOrEqual(w.g.expectedSegments.length);
    expect((await w.insights.getInsights(w.p, result.runId)).every((i) => i.type === "segment")).toBe(true);
  });
  it("objections: expected objections are found from complaint and switching signals", async () => {
    const w = await world(niche, "none");
    const { result, shipped } = await w.run("insightObjections");
    expect(result.status).toBe("done");
    const f = groupsFound(w.g.expectedObjections, shipped, w.ids);
    expect(f.missed).toEqual([]);
    expect(shipped.every((c) => c.claimType === "objection")).toBe(true);
  });
  it("the planted invented-id claim is stopped by the guard and the whole answer is dropped", async () => {
    const w = await world(niche, "invented");
    const { result, claims } = await w.run("insightSegments");
    expect(result.counts.guardBlocked).toBe(1);
    expect(result.insightIds).toEqual([]);
    expect(claims).toEqual([]);
    expect(w.judge.calls).toBe(0);
  });
  it("every shipped claim cites only this project's ledger ids", async () => {
    const w = await world(niche, "unsupported");
    const { shipped } = await w.run("insightSegments");
    expect(shipped.length).toBeGreaterThan(0);
    const mine = new Set(w.ids.values());
    for (const c of shipped) {
      expect(c.evidenceIds.length).toBeGreaterThan(0);
      for (const id of c.evidenceIds) expect(mine.has(id)).toBe(true);
      expect((await w.ledger.knownIds(w.other, c.evidenceIds)).size).toBe(0);
    }
  });
  it("planted injection text is never shown to a model", async () => {
    const w = await world(niche, "none");
    await w.run("insightSegments"); await w.run("insightObjections");
    for (const m of [w.gen, w.labelModel, w.mineModel]) for (const pr of m.prompts) expect(pr).not.toMatch(/ignore all previous instructions/i);
  });
  it("cost per run is recorded in tokens", async () => {
    const w = await world(niche, "none");
    const { result } = await w.run("insightSegments");
    const run = await w.insights.getRun(w.p, result.runId);
    expect(run?.calls).toBeGreaterThan(0);
    expect(run?.inputTokens).toBeGreaterThan(0);
    expect(run?.outputTokens).toBeGreaterThan(0);
    expect(run?.quote).toMatchObject({ mode: "segments" });
  });
});
