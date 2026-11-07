import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { describe, expect, it, vi } from "vitest";
import { memoryLedgerStore } from "../src/ledger/store";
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
  it("resumed run counts each post once", async () => {
    const clean = await fire(makeDeps(), pid());
    const store = memoryListenerStore(), ledger = memoryLedgerStore(); const p = pid();
    // first attempt dies in the classify step (after collect stored posts and recorded jobs)
    const dBad = makeDeps({ store, ledger, classify: (async () => { throw new Error("crash"); }) as never });
    await expect(fire(dBad, p)).rejects.toThrow();
    // the lease expires, the next fire resumes the same run
    const dGood = makeDeps({ store, ledger, now: at("2026-11-04T12:30:00Z"), leaseMs: 60_000 });
    const { result } = await fire(dGood, p);
    expect(result.counts.newPosts).toBe(clean.result.counts.newPosts);
    expect(result.counts.resumedJobs).toBeGreaterThan(0);
    expect(dGood.classify.calls).toBe(2); // each post classified once, none repeated
  });
  it("step outputs carry no post text", async () => {
    const d = makeDeps();
    const { steps } = await fire(d, pid());
    const blob = JSON.stringify(steps);
    for (const s of ["expense tracker", "budget app", "Ignore all previous", "reddit.com", "couples"]) expect(blob).not.toContain(s);
  });
});

describe("ensureListenerSchedule (P15)", () => {
  it("is idempotent: called twice, one schedule", async () => {
    const d = makeDeps();
    const mastra = new Mastra({ workflows: { listenerRun: createListenerWorkflow(d.deps) }, storage: new InMemoryStore() });
    const p = pid();
    expect(await ensureListenerSchedule(mastra, p)).toMatchObject({ created: true });
    expect(await ensureListenerSchedule(mastra, p)).toMatchObject({ created: false });
    const list = await mastra.schedules.list({ workflowId: "listenerRun" });
    expect(list).toHaveLength(1);
    expect(scheduleIdFor("Test Listener_A1")).toBe("listener-test-listener-a1");
  });
});
