import { describe, expect, it } from "vitest";
import { runTurn } from "../src/onboarding/turn";
import { createOnboardingTurnWorkflow } from "../src/onboarding/workflow";
import { memorySpendStore } from "../src/spend/store";
import { CTX, makeDeps } from "./helpers/onboarding-fakes";

const T0 = new Date("2026-11-17T10:00:00Z");
const withSpend = (opts: Parameters<typeof makeDeps>[0] = {}, caps = { projectUsd: 5, totalUsd: 50 }) => {
  const f = makeDeps(opts);
  const store = memorySpendStore();
  f.deps.spend = { store, clock: () => T0, caps, defaultModelId: "bedrock/deepseek.v3.2" };
  return { ...f, store };
};
const overCap = (store: ReturnType<typeof memorySpendStore>) => store.append({ projectId: CTX.projectId, runKind: "report", runId: "old", kind: "paid", inputTokens: 0, outputTokens: 0, usd: 4.99, at: T0 });

describe("onboarding turns are charged to the monthly record", () => {
  it("charges the understanding and the reply of a message turn, ids and numbers only", async () => {
    const { deps, store, calls } = withSpend({ script: { "Busy parents": { intent: "answer", briefPatch: { audience: "Busy parents" } } } });
    await runTurn(deps, CTX, { message: "Busy parents" });
    expect(calls.plain).toBe(1);
    expect(calls.respond).toBe(1);
    const ev = await store.events(CTX.projectId);
    expect(ev).toHaveLength(2);
    expect(ev.every((e) => e.runKind === "onboarding" && e.kind === "model" && e.usd > 0)).toBe(true);
    expect(ev.reduce((s, e) => s + e.inputTokens, 0)).toBe(40 + 60); // the fakes' usage: understand 40, reply 60
    expect(JSON.stringify(ev)).not.toContain("Busy parents");
  });

  it("charges nothing for a turn without a model call, and nothing for the site read (the Brief workflow charges that)", async () => {
    const { deps, store } = withSpend();
    await runTurn(deps, CTX, { message: "habito.app" }); // a bare URL: site read, no understanding call
    await runTurn(deps, CTX, { action: "confirm_site" }); // chips and template
    expect((await store.events(CTX.projectId)).filter((e) => e.runKind === "onboarding" && e.inputTokens === 100)).toHaveLength(0);
  });

  it("over the monthly limit: no understanding call, no reply call, the turn still completes with the template", async () => {
    const { deps, store, calls } = withSpend();
    await overCap(store);
    const r = await runTurn(deps, CTX, { message: "Busy parents" });
    expect(calls.plain + calls.guarded).toBe(0);
    expect(calls.respond).toBe(0);
    expect(r.reply.length).toBeGreaterThan(0);
    expect(r.plan.template).toBe(true);
    expect(r.record.fallbacks).toBeGreaterThan(0);
  });

  it("over the monthly limit: continue still finalizes, with no inference call and the default goal", async () => {
    const { deps, store, calls } = withSpend({ script: {} });
    await runTurn(deps, CTX, { message: "habito.app" });
    await overCap(store);
    const r = await runTurn(deps, CTX, { continue: true });
    expect(calls.infer).toBe(0);
    expect(r.finalized).toBe(true);
    expect(r.panel.fields.find((f) => f.field === "objective")).toMatchObject({ status: "inferred" });
  });

  it("charges the inference call when the Brief is finalized", async () => {
    const { deps, store, calls } = withSpend();
    await runTurn(deps, CTX, { message: "habito.app" });
    const r = await runTurn(deps, CTX, { continue: true });
    expect(r.finalized).toBe(true);
    expect(calls.infer).toBe(1);
    expect((await store.events(CTX.projectId)).some((e) => e.inputTokens === 80)).toBe(true);
  });

  it("without a spend record the turn behaves as before", async () => {
    const { deps, calls } = makeDeps();
    await runTurn(deps, CTX, { message: "Busy parents" });
    expect(calls.plain).toBe(1);
    expect(calls.respond).toBe(1);
  });

  it("H18: through the workflow, every charge of the turn carries the Mastra runId as wfRunId", async () => {
    const { deps, store } = withSpend({ script: { "Busy parents": { intent: "answer", briefPatch: { audience: "Busy parents" } } } });
    const r = await (await createOnboardingTurnWorkflow(deps).createRun({ runId: "wf-onb-1" })).start({ inputData: { ctx: CTX, input: { message: "Busy parents" } } });
    expect(r.status).toBe("success");
    const ev = await store.events(CTX.projectId);
    expect(ev).toHaveLength(2);
    expect(ev.every((e) => e.wfRunId === "wf-onb-1")).toBe(true);
  });
});
