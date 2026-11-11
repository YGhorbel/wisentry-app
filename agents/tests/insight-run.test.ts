import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyBrief } from "../src/brief/schema";
import { newEvidenceId } from "../src/ledger/schema";
import { memoryLedgerStore } from "../src/ledger/store";
import { createBudget, DEFAULT_BUDGET, type Budget } from "../src/listener/budget";
import { memoryListenerStore } from "../src/listener/store";
import { createInsightAgents } from "../src/insights/agents";
import { quoteBlock } from "../src/insights/prompt";
import { runMode } from "../src/insights/run";
import { createInsightTools } from "../src/insights/tools";
import { idsIn, rid, scriptedJudge, scriptedModel, seedLedger, turnsModel, type JudgeScript, type Turn } from "./helpers/insight-fakes";

const NOW = new Date("2026-11-04T12:00:00Z");
const TEXTS = [
  "I keep forgetting who paid for groceries in our flat share",
  "splitting groceries with roommates always ends in an argument",
  "who paid for what in the flat share is a monthly argument",
  "we argue about the groceries bill every month",
];
const claim = (ids: string[], over: Record<string, unknown> = {}) => ({ text: "Flat sharers argue about who paid", claimType: "segment", evidenceIds: ids, strength: "strong", kind: "observed", ...over });
const answer = (...claims: unknown[]) => JSON.stringify({ claims });

async function setup(opts: { model?: ReturnType<typeof scriptedModel> | ReturnType<typeof turnsModel>; judge?: ReturnType<typeof scriptedJudge>; caps?: Partial<typeof DEFAULT_BUDGET> } = {}) {
  const a = `test-insight-${rid()}`, b = `test-insight-${rid()}`;
  const ledger = memoryLedgerStore();
  const rows = await seedLedger(ledger, a, TEXTS.map((text, i) => ({ text, publishedAt: `2026-10-2${i}T00:00:00Z` })));
  const other = await seedLedger(ledger, b, [{ text: "a row that only exists in the other project", publishedAt: "2026-10-20T00:00:00Z" }]);
  const budget = createBudget({ ...DEFAULT_BUDGET, ...opts.caps });
  const knownIds = vi.fn(ledger.knownIds.bind(ledger));
  const tools = createInsightTools({ ledger, listener: memoryListenerStore(), briefs: { latest: async (p) => emptyBrief({ projectId: p, createdBy: "site" }) }, budget: createBudget({ ...DEFAULT_BUDGET, maxEmbedTexts: 0 }) });
  const m = opts.model ?? scriptedModel((pr) => answer(claim(idsIn(pr).slice(0, 3))));
  const agents = createInsightAgents(m.model, { knownIds, tools });
  const judge = opts.judge ?? scriptedJudge();
  const deps = { ledger, agents, judge, clock: () => NOW };
  const prompt = `${rows.map((r) => quoteBlock(r)).join("\n")}\nWrite the claims.`;
  const run = (mode: "segments" | "objections" | "explore" = "segments", over: Record<string, unknown> = {}) => runMode(deps, { projectId: a, runId: "irun_aaaaaaaaaaaaaaaaaaaa", mode, prompt, budget, ...over });
  return { a, b, ledger, rows, other, budget, knownIds, m, judge, deps, run };
}

afterEach(() => vi.restoreAllMocks());

describe("runMode: guard end to end", () => {
  it("an invented evidence id trips the guard and nothing is verified", async () => {
    const t = await setup({ model: scriptedModel((pr) => answer(claim([idsIn(pr)[0], newEvidenceId()]))) });
    const r = await t.run();
    expect(r.insights).toEqual([]);
    expect(r.gaps).toEqual([{ reason: "guard_blocked" }]);
    expect(r.counts.guardBlocked).toBe(1);
    expect(t.judge.calls).toBe(0);
    expect(await t.ledger.getClaims(t.a, "irun_aaaaaaaaaaaaaaaaaaaa")).toEqual([]);
  });
  it("another project's evidence id trips the guard", async () => {
    let otherId = "";
    const t = await setup({ model: scriptedModel(() => answer(claim([otherId]))) });
    otherId = t.other[0].id;
    expect(await t.ledger.knownIds(t.b, [otherId])).toEqual(new Set([otherId])); // it is a real id, just not in this project
    const r = await t.run();
    expect(r.counts.guardBlocked).toBe(1);
    expect(r.insights).toEqual([]);
    expect(t.judge.calls).toBe(0);
  });
  it("a malformed id trips the guard", async () => {
    const t = await setup({ model: scriptedModel(() => answer(claim(["evidence-7"]))) });
    expect((await t.run()).counts.guardBlocked).toBe(1);
  });
  it("the guard looks ids up under the run's project", async () => {
    const t = await setup();
    await t.run();
    expect(t.knownIds).toHaveBeenCalled();
    expect(t.knownIds.mock.calls.every((c) => c[0] === t.a)).toBe(true);
  });
});

describe("runMode: the Verifier decides what ships", () => {
  it("a planted unsupported claim with real ids is rejected and becomes a gap", async () => {
    const t = await setup({ model: scriptedModel((pr) => answer(claim(idsIn(pr).slice(0, 3)), claim(idsIn(pr).slice(0, 3), { text: "PLANTED: most flat sharers want a crypto wallet" }))), judge: scriptedJudge((txt) => (txt.startsWith("PLANTED") ? "unsupported" : "supported")) });
    const r = await t.run();
    expect(r.insights).toHaveLength(1);
    expect(r.gaps.map((g) => g.reason)).toContain("judge_unsupported");
    expect(r.counts).toMatchObject({ drafted: 2, shipped: 1, verified: 1, rejected: 1 });
    const saved = await t.ledger.getClaims(t.a, "irun_aaaaaaaaaaaaaaaaaaaa");
    expect(saved.find((c) => c.text.startsWith("PLANTED"))?.status).toBe("rejected");
  });
  it("supported claims ship as insights that point at saved claims", async () => {
    const t = await setup();
    const r = await t.run();
    expect(r.insights).toHaveLength(1);
    const saved = await t.ledger.getClaims(t.a, "irun_aaaaaaaaaaaaaaaaaaaa");
    expect(saved.map((c) => c.id)).toContain(r.insights[0].claimId);
    expect(r.insights[0]).toMatchObject({ type: "segment", confidence: "high" }); // verified and strong
  });
  it("partial claims ship downgraded with a caveat", async () => {
    const t = await setup({ judge: scriptedJudge(() => "partial") });
    const r = await t.run();
    expect(r.counts.downgraded).toBe(1);
    const saved = await t.ledger.getClaims(t.a, "irun_aaaaaaaaaaaaaaaaaaaa");
    expect(saved[0]).toMatchObject({ status: "downgraded", strength: "moderate", kind: "inferred" });
    expect(saved[0].caveats.join(" ")).toMatch(/partly supported/i);
    expect(r.insights[0].confidence).toBe("medium");
  });
  it("judge outage: nothing ships, every claim is a gap, unverified is counted", async () => {
    const t = await setup({ judge: scriptedJudge(() => "unavailable") });
    const r = await t.run();
    expect(r.insights).toEqual([]);
    expect(r.counts.unverified).toBe(1);
    expect(r.gaps.map((g) => g.reason)).toEqual(["judge_unavailable"]);
  });
  it("segments mode cannot ship a non-segment claim type", async () => {
    const t = await setup({ model: scriptedModel((pr) => answer(claim(idsIn(pr).slice(0, 3), { claimType: "demand" }))) });
    const r = await t.run("segments");
    expect(r.insights).toEqual([]);
    expect(r.counts.wrongType).toBe(1);
    expect(r.gaps).toEqual([{ reason: "wrong_claim_type" }]);
    expect(t.judge.calls).toBe(0);
  });
  it("an answer with no citation at all is blocked by the guard", async () => {
    const t = await setup({ model: scriptedModel(() => "not json") });
    expect((await t.run()).gaps).toEqual([{ reason: "guard_blocked" }]);
  });
  it("a cited but unparseable answer is a gap, not a crash", async () => {
    const t = await setup({ model: scriptedModel((pr) => JSON.stringify({ wrong: idsIn(pr)[0] })) });
    const r = await t.run();
    expect(r.gaps).toEqual([{ reason: "answer_fallback" }]);
    expect(r.counts.answerFallback).toBe(1);
  });
  it("a model error is a gap and is counted", async () => {
    const { mockModel } = await import("./helpers/mock-model");
    const t = await setup({ model: mockModel(new Error("provider down")) as never });
    const r = await t.run();
    expect(r.counts.answerError + r.counts.answerFallback).toBe(1);
    expect(r.insights).toEqual([]);
  });
  it("themes attach to the insight whose claim cites their evidence", async () => {
    const t = await setup();
    const theme = { id: "thm_aaaaaaaaaaaaaaaaaaaa", projectId: t.a, runId: "irun_aaaaaaaaaaaaaaaaaaaa", label: "x", evidenceIds: t.rows.slice(0, 3).map((x) => x.id), size: 3 };
    const r = await t.run("segments", { themes: [theme] });
    expect(r.insights[0].themeId).toBe(theme.id);
  });
});

describe("runMode: budget", () => {
  it("every model and judge call was quoted first and spent", async () => {
    const t = await setup();
    const quotes: string[] = [];
    const orig = t.budget.quote.bind(t.budget);
    t.budget.quote = ((k: Parameters<Budget["quote"]>[0], e: Parameters<Budget["quote"]>[1]) => (quotes.push(k), orig(k, e))) as Budget["quote"];
    await t.run();
    const made = (t.m as { state: { calls: number } }).state.calls + t.judge.calls;
    expect(quotes.filter((k) => k === "model")).toHaveLength(made);
    expect(t.budget.spent().modelCalls).toBe(made);
    expect(t.budget.spent().inputTokens).toBeGreaterThan(0);
  });
  it("a spent budget stops before the first call: no model call, run stopped", async () => {
    const t = await setup({ caps: { maxModelCalls: 0 } });
    const r = await t.run();
    expect((t.m as { state: { calls: number } }).state.calls).toBe(0);
    expect(r).toMatchObject({ insights: [], stopReason: "budget", gaps: [{ reason: "budget" }] });
  });
  it("budget spent between explore steps: no further model call, nothing ships", async () => {
    const turns: Turn[] = [{ tool: "getBrief", input: {} }, { text: "never reached" }];
    const m = turnsModel(turns);
    const t = await setup({ model: m, caps: { maxModelCalls: 1 } });
    const r = await t.run("explore");
    expect(m.state.calls).toBe(1);
    expect(r).toMatchObject({ insights: [], stopReason: "budget" });
    expect(t.judge.calls).toBe(0);
  });
  it("explore runs a tool step then answers; both steps and the judge are paid for", async () => {
    let ids: string[] = [];
    const m = turnsModel([{ tool: "getBrief", input: {} }, { text: () => answer(claim(ids.slice(0, 3), { claimType: "demand" })) }]);
    const t = await setup({ model: m });
    ids = t.rows.map((r) => r.id);
    const r = await t.run("explore");
    expect(m.state.calls).toBe(2);
    expect(t.judge.calls).toBe(1);
    expect(t.budget.spent().modelCalls).toBe(3);
    expect(r.counts.shipped).toBe(1);
    expect(r.insights[0].type).toBe("demand");
  });
  it("a judge budget refusal leaves the claim unverified and stops the run as budget", async () => {
    const t = await setup({ caps: { maxModelCalls: 1 } });
    const r = await t.run();
    expect(t.judge.calls).toBe(0);
    expect(r.counts.unverified).toBe(1);
    expect(r.stopReason).toBe("budget");
    expect(r.insights).toEqual([]);
  });
});

describe("runMode: logs", () => {
  it("log lines carry rule names and counts only", async () => {
    const lines: string[] = [];
    for (const k of ["log", "info", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(" ")); });
    const t = await setup({ model: scriptedModel((pr) => answer(claim(idsIn(pr).slice(0, 3)), claim([newEvidenceId()]))) });
    await t.run();
    const t2 = await setup({ judge: scriptedJudge(() => "partial") });
    await t2.run();
    const all = lines.join("\n");
    expect(all.length).toBeGreaterThan(0);
    for (const secret of ["groceries", "flat share", "Flat sharers", "who paid"]) expect(all).not.toContain(secret);
  });
});
