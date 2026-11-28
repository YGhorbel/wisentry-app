import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sha256 } from "../src/listener/post";
import { memoryLeases } from "../src/lease";
import { createVisibilityWorkflow, ensureVisibilitySchedule, visScheduleIdFor } from "../src/visibility/workflow";
import { runVisibility, type VisRunDeps } from "../src/visibility/run";
import { promptHash } from "../src/visibility/seed";
import { memoryVisStore } from "../src/visibility/store-memory";
import { stubTarget } from "../src/visibility/target-stub";
import { TargetError, type AnswerTarget } from "../src/visibility/targets";
import { newEntityId, newPromptId, type Entity } from "../src/visibility/types";

const rid = () => Math.random().toString(36).slice(2, 10);
const NOW = new Date("2026-11-11T07:00:00Z");

function counting(t: AnswerTarget, fail?: (n: number) => boolean) {
  const c = { calls: 0 };
  const wrapped: AnswerTarget = { ...t, ask: async (p, ctx, o) => { c.calls++; if (fail?.(c.calls)) throw new TargetError("engine_error"); return t.ask(p, ctx, o); } };
  return { t: wrapped, c };
}
async function setup(opts: { engines?: string[]; prompts?: number; competitors?: number; maxUsdRun?: number; maxUsdMonth?: number; paused?: boolean } = {}) {
  const store = memoryVisStore();
  const p = `test-vis-${rid()}`;
  await store.saveSettings({ ...(await store.getSettings(p)), engines: opts.engines ?? ["chatgpt", "claude"], maxUsdRun: opts.maxUsdRun ?? 0.5, maxUsdMonth: opts.maxUsdMonth ?? 10, paused: opts.paused ?? false });
  const ent = (kind: Entity["kind"], name: string, key: string): Entity => ({ id: newEntityId(), projectId: p, kind, name, domains: [], aliases: [], entityKey: key, source: "brief", enabled: true });
  await store.saveEntity(ent("brand", "Lumen", "lumen"));
  for (let i = 0; i < (opts.competitors ?? 1); i++) await store.saveEntity(ent("competitor", `Rival${i}`, `rival${i}`));
  for (let i = 0; i < (opts.prompts ?? 3); i++) { const text = `question ${i} about serums`; await store.savePrompt({ id: newPromptId(), projectId: p, text, textHash: promptHash(text), tags: [], systemTags: ["non_branded"], source: "brief", enabled: true }); }
  return { store, p };
}
function mkDeps(store: ReturnType<typeof memoryVisStore>, targets: (e: string) => AnswerTarget, over: Partial<VisRunDeps> = {}): VisRunDeps {
  return {
    store, leases: memoryLeases(), clock: () => NOW, runType: "dev",
    resolveTargets: (engines) => ({ targets: engines.map(targets), skipped: {} }),
    ...over,
  };
}
const paid = (engineId: string, worst = 0.05, typical = 0.02): AnswerTarget => ({ ...stubTarget(engineId), id: `paid-${engineId}`, terms: "ok", price: { typicalUsd: typical, worstUsd: worst }, ask: async (p, c, o) => ({ ...(await stubTarget(engineId).ask(p, c, o)), costUsd: typical }) });

afterEach(() => vi.restoreAllMocks());

describe("runVisibility with the stub", () => {
  it("asks every enabled prompt for every engine once and stores answers with citations and search queries", async () => {
    const { store, p } = await setup({ prompts: 3, engines: ["chatgpt", "claude"] });
    const out = await runVisibility(mkDeps(store, (e) => stubTarget(e)), { projectId: p, trigger: "manual" });
    expect(out).toMatchObject({ status: "done", quoteUsd: 0 });
    const answers = await store.readAnswers(p, { fromDay: "2026-11-01", limit: 50 });
    expect(answers).toHaveLength(6);
    expect(new Set(answers.map((a) => `${a.promptId}|${a.engineId}`)).size).toBe(6);
    expect(answers.every((a) => a.status === "ok" && a.citations.length > 0 && a.searchQueries.length > 0 && a.judgeStatus === "pending" && a.day === "2026-11-11")).toBe(true);
    expect(out.counts.asked).toBe(6);
    const run = await store.getRun(p, out.runId!);
    expect(run).toMatchObject({ status: "done", triggeredBy: "manual" });
  });

  it("skips disabled prompts", async () => {
    const { store, p } = await setup({ prompts: 2, engines: ["chatgpt"] });
    const first = (await store.listPrompts(p))[0];
    await store.savePrompt({ ...first, enabled: false });
    await runVisibility(mkDeps(store, (e) => stubTarget(e)), { projectId: p, trigger: "manual" });
    expect(await store.readAnswers(p, { fromDay: "2026-11-01", limit: 50 })).toHaveLength(1);
  });

  it("a second fire the same day is a duplicate and makes zero target calls", async () => {
    const { store, p } = await setup();
    const { t, c } = counting(stubTarget("chatgpt"));
    const deps = mkDeps(store, () => t);
    await runVisibility(deps, { projectId: p, trigger: "schedule" });
    const before = c.calls;
    const again = await runVisibility(deps, { projectId: p, trigger: "schedule" });
    expect(again.status).toBe("duplicate");
    expect(c.calls).toBe(before);
  });

  it("a failed job fails the run, and the retry asks only what is missing", async () => {
    const { store, p } = await setup({ prompts: 3, engines: ["chatgpt"] });
    const first = counting(stubTarget("chatgpt"), (n) => n === 2);
    const r1 = await runVisibility(mkDeps(store, () => first.t), { projectId: p, trigger: "schedule" });
    expect(r1).toMatchObject({ status: "failed" });
    expect(r1.counts.engine_error).toBe(1);
    expect(await store.readAnswers(p, { fromDay: "2026-11-01", limit: 50 })).toHaveLength(2); // the run continued past the failure
    const second = counting(stubTarget("chatgpt"));
    const r2 = await runVisibility(mkDeps(store, () => second.t), { projectId: p, trigger: "schedule" });
    expect(r2.status).toBe("done");
    expect(second.c.calls).toBe(1);
    expect(await store.readAnswers(p, { fromDay: "2026-11-01", limit: 50 })).toHaveLength(3);
  });

  it("a held lease blocks the run with no calls", async () => {
    const { store, p } = await setup();
    const leases = memoryLeases();
    await leases.acquire(p, "visibilityRun", "someone-else", 600_000, NOW);
    const { t, c } = counting(stubTarget("chatgpt"));
    const out = await runVisibility(mkDeps(store, () => t, { leases }), { projectId: p, trigger: "manual" });
    expect(out.status).toBe("locked");
    expect(c.calls).toBe(0);
  });

  it("releases the lease when the run ends", async () => {
    const { store, p } = await setup();
    const leases = memoryLeases();
    await runVisibility(mkDeps(store, (e) => stubTarget(e), { leases }), { projectId: p, trigger: "manual" });
    expect(await leases.acquire(p, "visibilityRun", "next", 60_000, NOW)).toBe(true);
  });

  it("stops when the lease is taken mid-run", async () => {
    const { store, p } = await setup({ prompts: 5, engines: ["chatgpt"] });
    const real = memoryLeases();
    const stolen = { v: false };
    const leases = { ...real, renew: async (...a: Parameters<typeof real.renew>) => (stolen.v ? false : real.renew(...a)) };
    let n = 0;
    const t: AnswerTarget = { ...stubTarget("chatgpt"), ask: async (...a) => { if (++n === 2) stolen.v = true; return stubTarget("chatgpt").ask(...a); } };
    const out = await runVisibility(mkDeps(store, () => t, { leases, concurrency: 1 }), { projectId: p, trigger: "manual" });
    expect(out.status).toBe("failed");
    expect(out.stopReason).toBe("lease_lost");
    expect(n).toBe(2);
  });
});

describe("quotes and caps", () => {
  it("refuses a run whose worst-case quote is over max_usd_run before any call", async () => {
    const { store, p } = await setup({ prompts: 2, engines: ["chatgpt"], maxUsdRun: 0.05 });
    const { t, c } = counting(paid("chatgpt", 0.05));
    const out = await runVisibility(mkDeps(store, () => t), { projectId: p, trigger: "manual" });
    expect(out).toMatchObject({ status: "capped", stopReason: "over_quote", quoteUsd: 0.1 });
    expect(c.calls).toBe(0);
    expect(out.runId).toBeUndefined(); // refused before a run row exists
  });

  it("refuses a run that would pass the month's cap", async () => {
    const { store, p } = await setup({ prompts: 2, engines: ["chatgpt"], maxUsdMonth: 1 });
    const run = (await store.claimRun({ projectId: p, runKey: "earlier", triggeredBy: "manual", now: new Date("2026-11-02T00:00:00Z") })) as { runId: string };
    const prm = (await store.listPrompts(p))[0];
    await store.insertAnswer({ id: "ans_aaaaaaaaaaaaaaaaaaaa", projectId: p, runId: run.runId, promptId: prm.id, engineId: "chatgpt", surface: "api", modelVersion: "", jobKey: "old", askedAt: new Date("2026-11-02T00:00:00Z"), day: "2026-11-02", status: "ok", text: "x", textHash: "h", citations: [], sources: [], searchQueries: [], inputTokens: 0, outputTokens: 0, costUsd: 0.95, judgeStatus: "judged" });
    const { t, c } = counting(paid("chatgpt", 0.05));
    const out = await runVisibility(mkDeps(store, () => t), { projectId: p, trigger: "manual" });
    expect(out).toMatchObject({ status: "capped", stopReason: "monthly_cap" });
    expect(c.calls).toBe(0);
  });

  it("refuses a paid call past the call limit and stops with budget", async () => {
    const { store, p } = await setup({ prompts: 4, engines: ["chatgpt"] });
    const { t, c } = counting(paid("chatgpt", 0.01, 0.01));
    const out = await runVisibility(mkDeps(store, () => t, { maxPaidCalls: 2 }), { projectId: p, trigger: "manual" });
    expect(c.calls).toBe(2);
    expect(out.status).toBe("capped");
    expect(out.stopReason).toBe("budget");
    expect(out.counts.budget).toBeGreaterThan(0);
    expect(out.costUsd).toBeCloseTo(0.02, 6);
  });

  it("records cost from what the target reported", async () => {
    const { store, p } = await setup({ prompts: 2, engines: ["chatgpt"], maxUsdRun: 1 });
    const out = await runVisibility(mkDeps(store, () => paid("chatgpt", 0.05, 0.03)), { projectId: p, trigger: "manual" });
    expect(out.status).toBe("done");
    expect(out.costUsd).toBeCloseTo(0.06, 6);
    expect(await store.monthSpendUsd(p, "2026-11")).toBeCloseTo(0.06, 6);
  });
});

describe("preflight refusals and target rules", () => {
  it("does not start when paused, with no engines, no prompts or no brand", async () => {
    for (const [o, reason] of [[{ paused: true }, "paused"], [{ engines: [] as string[] }, "no_engines"], [{ prompts: 0 }, "no_prompts"]] as const) {
      const { store, p } = await setup(o);
      const { t, c } = counting(stubTarget("chatgpt"));
      const out = await runVisibility(mkDeps(store, () => t), { projectId: p, trigger: "manual" });
      expect(out).toMatchObject({ status: "capped", stopReason: reason });
      expect(c.calls).toBe(0);
    }
    const store = memoryVisStore();
    await store.saveSettings({ ...(await store.getSettings("nobrand")), engines: ["chatgpt"] });
    await store.savePrompt({ id: newPromptId(), projectId: "nobrand", text: "a question without a brand", textHash: promptHash("a question without a brand"), tags: [], systemTags: [], source: "user", enabled: true });
    expect(await runVisibility(mkDeps(store, (e) => stubTarget(e)), { projectId: "nobrand", trigger: "manual" })).toMatchObject({ status: "capped", stopReason: "no_brand" });
  });

  it("never asks a target the resolver left out, and counts why", async () => {
    const { store, p } = await setup({ engines: ["chatgpt", "claude"], prompts: 1 });
    const deps = mkDeps(store, (e) => stubTarget(e), { resolveTargets: () => ({ targets: [stubTarget("chatgpt")], skipped: { target_terms_blocked: 1 } }) });
    const out = await runVisibility(deps, { projectId: p, trigger: "manual" });
    expect(out.counts.target_terms_blocked).toBe(1);
    expect((await store.readAnswers(p, { fromDay: "2026-11-01", limit: 10 })).map((a) => a.engineId)).toEqual(["chatgpt"]);
  });

  it("stores an empty engine reply as a failed answer with its reason, not as evidence", async () => {
    const { store, p } = await setup({ prompts: 1, engines: ["chatgpt"] });
    const empty: AnswerTarget = { ...stubTarget("chatgpt"), ask: async () => ({ text: "  ", citations: [], sources: [], searchQueries: [], modelVersion: "m", inputTokens: 1, outputTokens: 0, costUsd: 0 }) };
    const out = await runVisibility(mkDeps(store, () => empty), { projectId: p, trigger: "manual" });
    const a = (await store.readAnswers(p, { fromDay: "2026-11-01", limit: 10 }))[0];
    expect(a).toMatchObject({ status: "failed", reasonId: "empty_answer" });
    expect(out.counts.empty_answer).toBe(1);
    expect(await store.pendingAnswers(p, out.runId!)).toEqual([]);
  });

  it("cuts a very long answer to the stored limit", async () => {
    const { store, p } = await setup({ prompts: 1, engines: ["chatgpt"] });
    const big: AnswerTarget = { ...stubTarget("chatgpt"), ask: async () => ({ text: "a".repeat(50_000), citations: [], sources: [], searchQueries: [], modelVersion: "m", inputTokens: 1, outputTokens: 1, costUsd: 0 }) };
    await runVisibility(mkDeps(store, () => big), { projectId: p, trigger: "manual" });
    expect((await store.readAnswers(p, { fromDay: "2026-11-01", limit: 10 }))[0].text).toHaveLength(20_000);
  });

  it("stops new calls when the run is cancelled", async () => {
    const { store, p } = await setup({ prompts: 6, engines: ["chatgpt"] });
    const ac = new AbortController();
    const t: AnswerTarget = { ...stubTarget("chatgpt"), ask: async (...a) => { ac.abort(); return stubTarget("chatgpt").ask(...a); } };
    const out = await runVisibility(mkDeps(store, () => t, { concurrency: 1 }), { projectId: p, trigger: "manual", signal: ac.signal });
    expect(out.status).toBe("cancelled");
    expect(await store.readAnswers(p, { fromDay: "2026-11-01", limit: 10 })).toHaveLength(1);
  });
});

describe("judge hook, rollups and logs", () => {
  it("calls the judge hook once with ids, then rebuilds the daily counts for the day", async () => {
    const { store, p } = await setup({ prompts: 1, engines: ["chatgpt"] });
    const judgeRun = vi.fn(async (projectId: string, runId: string) => {
      const [a] = await store.pendingAnswers(projectId, runId);
      const brand = (await store.listEntities(projectId)).find((e) => e.kind === "brand")!;
      await store.writeMentions([{ projectId, answerId: a.id, entityId: brand.id, judgeVersion: "j1", verdict: "positive", mentioned: true, position: 1, judgeKind: "llm", judgeModel: "fake" }]);
      await store.markJudged(projectId, a.id, "judged", "j1");
    });
    const out = await runVisibility(mkDeps(store, (e) => stubTarget(e), { judgeRun }), { projectId: p, trigger: "manual" });
    expect(judgeRun).toHaveBeenCalledTimes(1);
    expect(judgeRun).toHaveBeenCalledWith(p, out.runId);
    expect(await store.readRollups(p, "2026-11-11")).toHaveLength(1);
  });

  it("a judge that throws leaves the answers pending and fails nothing else", async () => {
    const { store, p } = await setup({ prompts: 1, engines: ["chatgpt"] });
    const out = await runVisibility(mkDeps(store, (e) => stubTarget(e), { judgeRun: async () => { throw new Error("judge down"); } }), { projectId: p, trigger: "manual" });
    expect(out.status).toBe("done");
    expect(out.counts.judge_unavailable).toBe(1);
    expect(await store.pendingAnswers(p, out.runId!)).toHaveLength(1);
  });

  it("logs ids and counts only, never prompt or answer text or brand names", async () => {
    const spies = [vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error"), vi.spyOn(console, "log")].map((s) => s.mockImplementation(() => {}));
    const { store, p } = await setup({ prompts: 2, engines: ["chatgpt"] });
    const target: AnswerTarget = { ...stubTarget("chatgpt"), ask: async () => ({ text: "SECRET-ANSWER-TEXT Lumen", citations: [], sources: [], searchQueries: ["SECRET-QUERY"], modelVersion: "m", inputTokens: 1, outputTokens: 1, costUsd: 0 }) };
    await runVisibility(mkDeps(store, () => target), { projectId: p, trigger: "manual" });
    await runVisibility(mkDeps(store, () => ({ ...target, ask: async () => { throw new TargetError("engine_error"); } })), { projectId: p, trigger: "schedule" });
    const logged = spies.flatMap((s) => s.mock.calls.map((c) => c.join(" "))).join("\n");
    expect(logged.length).toBeGreaterThan(0);
    for (const s of ["SECRET-ANSWER-TEXT", "SECRET-QUERY", "question 0 about serums", "Lumen"]) expect(logged).not.toContain(s);
  });
});

describe("workflow and schedule", () => {
  it("runs through a Mastra workflow and returns ids and counts only", async () => {
    const { store, p } = await setup({ prompts: 2, engines: ["chatgpt"] });
    const wf = createVisibilityWorkflow(mkDeps(store, (e) => stubTarget(e)));
    new Mastra({ workflows: { visibilityRun: wf }, storage: new InMemoryStore() });
    const r = await (await wf.createRun()).start({ inputData: { projectId: p, trigger: "manual" } });
    if (r.status !== "success") throw new Error(`workflow ${r.status}`);
    expect(r.result).toMatchObject({ status: "done", counts: { asked: 2 } });
    const blob = JSON.stringify(r.steps);
    for (const s of ["question 0 about serums", "Lumen"]) expect(blob).not.toContain(s);
    expect(await store.readAnswers(p, { fromDay: "2026-11-01", limit: 10 })).toHaveLength(2);
  });

  it("creates one schedule per project with the cadence's cron, and is idempotent", async () => {
    const { store } = await setup();
    const mastra = new Mastra({ workflows: { visibilityRun: createVisibilityWorkflow(mkDeps(store, (e) => stubTarget(e))) }, storage: new InMemoryStore() });
    const p = `test-vis-${rid()}`;
    const [a, b] = await Promise.all([ensureVisibilitySchedule(mastra, p, "weekly"), ensureVisibilitySchedule(mastra, p, "weekly")]);
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
    const list = await mastra.schedules.list({ workflowId: "visibilityRun" });
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list[0])).toContain("0 7 * * 1");
    expect(visScheduleIdFor("Acme.Co")).toMatch(/^visibility-acme-co-[0-9a-f]{8}$/);
    expect(visScheduleIdFor("Acme.Co")).not.toBe(visScheduleIdFor("acme-co"));
    expect(sha256("x")).toBeTruthy();
  });
});

describe("the shared monthly money limit (P07)", () => {
  it("a run is recorded as capped with monthly_cap and asks nothing when the shared limit has no room", async () => {
    const { memorySpendStore } = await import("../src/spend/store");
    const { store, p } = await setup({ engines: ["chatgpt"] });
    const c = counting(paid("chatgpt"));
    const d = mkDeps(store, () => c.t, { spend: { store: memorySpendStore(), clock: () => NOW, caps: { projectUsd: 0.01, totalUsd: 50 } } });
    const r = await runVisibility(d, { projectId: p, trigger: "manual" });
    expect(r).toMatchObject({ status: "capped", stopReason: "monthly_cap" });
    expect(c.c.calls).toBe(0);
  });
  it("a run inside the shared limit records its spend", async () => {
    const { memorySpendStore } = await import("../src/spend/store");
    const { store, p } = await setup({ engines: ["chatgpt"], prompts: 2 });
    const spendStore = memorySpendStore();
    const c = counting(paid("chatgpt"));
    const d = mkDeps(store, () => c.t, { spend: { store: spendStore, clock: () => NOW, caps: { projectUsd: 5, totalUsd: 50 } } });
    const r = await runVisibility(d, { projectId: p, trigger: "manual" });
    expect(r.status).toBe("done");
    expect(await spendStore.monthSpend(p, "2026-11")).toBeCloseTo(0.04, 6);
  });
  it("H18: a workflow run tags its spend with the Mastra runId; the spend runId stays the visibility run id", async () => {
    const { memorySpendStore } = await import("../src/spend/store");
    const { store, p } = await setup({ engines: ["chatgpt"], prompts: 2 });
    const spendStore = memorySpendStore();
    const wf = createVisibilityWorkflow(mkDeps(store, () => paid("chatgpt"), { spend: { store: spendStore, clock: () => NOW, caps: { projectUsd: 5, totalUsd: 50 } } }));
    const r = await (await wf.createRun({ runId: "wf-vis-1" })).start({ inputData: { projectId: p, trigger: "manual" } });
    if (r.status !== "success") throw new Error(`workflow ${r.status}`);
    const ev = await spendStore.events(p);
    expect(ev).toHaveLength(2);
    expect(ev.every((e) => e.wfRunId === "wf-vis-1" && e.runId === r.result.runId)).toBe(true);
  });
});
