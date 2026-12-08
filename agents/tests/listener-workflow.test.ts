import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { describe, expect, it, vi } from "vitest";
import { memoryLedgerStore } from "../src/ledger/store";
import { prepareRun, runCollect } from "../src/listener/run";
import { createListenerWorkflow, type ListenerRunResult } from "../src/listener/workflow";
import { ensureListenerSchedule, scheduleIdFor } from "../src/listener/schedule";
import { memoryListenerStore } from "../src/listener/store";
import { makeDeps, rid } from "./helpers/listener-fakes";

const pid = () => `test-listener-${rid()}`;
async function fire(d: ReturnType<typeof makeDeps>, projectId: string) {
  const wf = createListenerWorkflow(d.deps);
  const r = await (await wf.createRun()).start({ inputData: { projectId } });
  if (r.status !== "success") throw new Error(`workflow ${r.status}`);
  return { result: r.result as ListenerRunResult, steps: r.steps };
}
const at = (iso: string) => () => new Date(iso);

describe("listenerRun workflow", () => {
  it("runs end to end and records the run", async () => {
    const d = makeDeps(); const p = pid();
    const { result } = await fire(d, p);
    expect(result).toMatchObject({ status: "done", calls: 2, inputTokens: 200 });
    expect(result.counts.newPosts).toBe(4);
    expect(result.embeddings).toBe("on");
  });
  it("A5: free mode (no embedder) still finishes, and the result says why there were no embeddings", async () => {
    const d = makeDeps({ embedder: undefined, embedStatus: "off_free_mode" }); const p = pid();
    const { result } = await fire(d, p);
    expect(result).toMatchObject({ status: "done", embeddings: "off_free_mode" });
    expect(result.counts.embedSkipped).toBe(1);
    expect(d.embedder.calls).toHaveLength(0);
  });
  it("two sequential fires in the same hour: the second is a duplicate and calls neither adapter nor classifier", async () => {
    const store = memoryListenerStore(), ledger = memoryLedgerStore(); const p = pid();
    const d1 = makeDeps({ store, ledger }); await fire(d1, p);
    const d2 = makeDeps({ store, ledger, now: at("2026-11-04T12:40:00Z") });
    const search = vi.spyOn(d2.adapter, "search"), fetch = vi.spyOn(d2.adapter, "fetch");
    const { result } = await fire(d2, p);
    expect(result.status).toBe("duplicate");
    expect(search).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled(); expect(d2.classify.calls).toBe(0);
  });
  it("concurrent duplicate fire is a no-op", async () => {
    const store = memoryListenerStore(), ledger = memoryLedgerStore(); const p = pid();
    const a = makeDeps({ store, ledger }), b = makeDeps({ store, ledger });
    const [x, y] = await Promise.all([fire(a, p), fire(b, p)]);
    const statuses = [x.result.status, y.result.status].sort();
    expect(statuses).toEqual(["done", "duplicate"]);
    expect(a.classify.calls + b.classify.calls).toBe(2); // classified once in total
  });
  it("a fire in the next hour runs and finds no new posts", async () => {
    const store = memoryListenerStore(), ledger = memoryLedgerStore(); const p = pid();
    await fire(makeDeps({ store, ledger }), p);
    const d2 = makeDeps({ store, ledger, now: at("2026-11-04T13:05:00Z") });
    const { result } = await fire(d2, p);
    expect(result.status).toBe("done");
    expect(result.counts.newPosts ?? 0).toBe(0);
    expect(d2.classify.calls).toBe(0);
  });
  it("a skipped fire widens the next window", async () => {
    const store = memoryListenerStore(), ledger = memoryLedgerStore(); const p = pid();
    const r1 = await fire(makeDeps({ store, ledger, now: at("2026-11-01T06:00:00Z") }), p); // finishes at day 1
    const next = (await store.getRun(p, r1.result.runId))!;
    // two days pass with no fire (skipped), then a run on day 4
    const r2 = await fire(makeDeps({ store, ledger, now: at("2026-11-04T06:00:00Z") }), p);
    const rec = (await store.getRun(p, r2.result.runId))!;
    expect(rec.windowFrom.toISOString()).toBe(next.windowTo.toISOString());
    expect(rec.windowTo.getTime() - rec.windowFrom.getTime()).toBe(3 * 86_400_000);
  });
  it("resumed run counts each post once (the first attempt dies after collect)", async () => {
    const clean = await fire(makeDeps(), pid());
    const store = memoryListenerStore(), ledger = memoryLedgerStore(); const p = pid();
    const d1 = makeDeps({ store, ledger, leaseMs: 60_000 });
    const prep = await prepareRun(d1.deps, p);
    if (prep.kind !== "ready") throw new Error("not ready");
    await runCollect(d1.deps, prep.state); // ...and the process dies here: no classify, no finish
    const d2 = makeDeps({ store, ledger, now: at("2026-11-04T12:30:00Z"), leaseMs: 60_000 });
    const { result } = await fire(d2, p);
    expect(result.status).toBe("done");
    expect(result.counts.newPosts).toBe(clean.result.counts.newPosts);
    expect(result.counts.resumedJobs).toBeGreaterThan(0);
    expect(d2.classify.calls).toBe(2); // each stored post classified once
    expect(d2.adapter.fetch).toBeDefined();
  });
  it("a classify crash is recorded as failed and the same hour resumes it", async () => {
    const store = memoryListenerStore(), ledger = memoryLedgerStore(); const p = pid();
    const bad = makeDeps({ store, ledger, classify: (async () => { throw new Error("crash"); }) as never });
    const { result: first } = await fire(bad, p);
    expect(first.status).toBe("failed");
    const { result } = await fire(makeDeps({ store, ledger, now: at("2026-11-04T12:20:00Z") }), p);
    expect(result.status).toBe("done");
    expect(result.counts.newPosts).toBe(4);
  });
  it("step outputs carry no post text", async () => {
    const d = makeDeps();
    const { steps } = await fire(d, pid());
    const blob = JSON.stringify(steps);
    for (const s of ["expense tracker", "budget app", "Ignore all previous", "reddit.com", "couples"]) expect(blob).not.toContain(s);
  });
});

describe("ensureListenerSchedule (P15)", () => {
  it("two concurrent calls end with one schedule and no error", async () => {
    const mastra = new Mastra({ workflows: { listenerRun: createListenerWorkflow(makeDeps().deps) }, storage: new InMemoryStore() });
    const p = pid();
    const [a, b] = await Promise.all([ensureListenerSchedule(mastra, p), ensureListenerSchedule(mastra, p)]);
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
  });
  it("is idempotent: called twice, one schedule", async () => {
    const d = makeDeps();
    const mastra = new Mastra({ workflows: { listenerRun: createListenerWorkflow(d.deps) }, storage: new InMemoryStore() });
    const p = pid();
    expect(await ensureListenerSchedule(mastra, p)).toMatchObject({ created: true });
    expect(await ensureListenerSchedule(mastra, p)).toMatchObject({ created: false });
    const list = await mastra.schedules.list({ workflowId: "listenerRun" });
    expect(list).toHaveLength(1);
    expect(scheduleIdFor("Test Listener_A1")).toMatch(/^listener-test-listener-a1-[0-9a-f]{8}$/);
    expect(scheduleIdFor("Acme.Co")).not.toBe(scheduleIdFor("acme-co"));
    expect(scheduleIdFor("x".repeat(100) + "a")).not.toBe(scheduleIdFor("x".repeat(100) + "b"));
  });
});

describe("H18: listener spend carries the workflow run id", () => {
  it("every spend event of a run has the Mastra runId as wfRunId; the spend runId stays per attempt", async () => {
    const { memorySpendStore } = await import("../src/spend/store");
    const store = memorySpendStore(); const p = pid();
    const d = makeDeps();
    d.deps.spend = { store, clock: () => new Date(), caps: { projectUsd: 5, totalUsd: 50 } };
    const r = await (await createListenerWorkflow(d.deps).createRun({ runId: "wf-listener-1" })).start({ inputData: { projectId: p } });
    expect(r.status).toBe("success");
    const ev = await store.events(p);
    expect(ev.length).toBeGreaterThan(0);
    expect(new Set(ev.map((e) => e.wfRunId))).toEqual(new Set(["wf-listener-1"]));
    expect(ev.every((e) => /:1$/.test(e.runId))).toBe(true);
  });
});
