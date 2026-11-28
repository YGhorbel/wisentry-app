// H3 (ADR #158 D1): app.run_steps rows from Mastra step results, the live-run heartbeat, the abandoned finish guard and the 30-day sweep.
// Fakes only: memory stores and a real Mastra run on InMemoryStore. No network, no model calls.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStepTracker, runStepsPrunable, snapshotReader, stepRowsOf, writeSteps } from "../src/harness/run-steps";
import { memoryRunStore } from "../src/harness/store-memory";
import { RUN_STEPS_RETENTION_DAYS, type RunStart } from "../src/harness/store";

const T0 = new Date("2026-11-18T10:00:00.000Z");
const ms = (min: number) => T0.getTime() + min * 60_000;
const at = (min: number) => new Date(ms(min));
const run = (over: Partial<RunStart> = {}): RunStart => ({ runId: "r1", projectId: "p1", workflowId: "w", runKind: "k", trigger: "founder", startedAt: T0, ...over });

afterEach(() => vi.restoreAllMocks());

describe("stepRowsOf", () => {
  it("maps each step to an id, a status, times and an error code, and skips the run input", () => {
    const rows = stepRowsOf({
      input: { projectId: "p1", idea: "an idea" },
      plan: { status: "success", output: { text: "page text" }, payload: {}, startedAt: ms(1), endedAt: ms(2) },
      fetch: { status: "failed", error: Object.assign(new Error("fetch failed for someone@example.com at https://a.example"), { name: "TimeoutError" }), payload: {}, startedAt: ms(2), endedAt: ms(3) },
      gate: { status: "suspended", payload: {}, startedAt: ms(3), suspendedAt: ms(4) },
      live: { status: "running", payload: {}, startedAt: ms(4) },
    }, 1);
    expect(rows).toEqual([
      { stepId: "plan", attempt: 1, status: "success", startedAt: at(1), endedAt: at(2) },
      { stepId: "fetch", attempt: 1, status: "failed", startedAt: at(2), endedAt: at(3), errorCode: "TimeoutError" },
      { stepId: "gate", attempt: 1, status: "suspended", startedAt: at(3) },
      { stepId: "live", attempt: 1, status: "running", startedAt: at(4) },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/example|idea|page text/);
  });

  it("never stores a message: an odd error name becomes Error, a tripwire becomes tripwire", () => {
    const rows = stepRowsOf({
      a: { status: "failed", error: { name: "a founder idea", message: "x" }, startedAt: ms(1), endedAt: ms(2) },
      b: { status: "failed", error: "Cannot read properties of undefined", startedAt: ms(1), endedAt: ms(2) },
      c: { status: "failed", error: new Error("blocked"), tripwire: { reason: "free text reason" }, startedAt: ms(1), endedAt: ms(2) },
      d: { status: "failed", startedAt: ms(1), endedAt: ms(2) },
    }, 1);
    expect(rows.map((r) => r.errorCode)).toEqual(["Error", "Error", "tripwire", "Error"]);
    expect(JSON.stringify(rows)).not.toMatch(/founder|Cannot|free text|blocked/);
  });

  it("skips entries that are not a step result, an unknown status, a bad id and bad times", () => {
    const rows = stepRowsOf({
      "has space": { status: "success", startedAt: ms(1), endedAt: ms(2) },
      ["x".repeat(201)]: { status: "success" },
      odd: { status: "done" },
      notObj: "success",
      canceled: { status: "canceled" },
      badTime: { status: "success", startedAt: "yesterday", endedAt: Number.NaN },
    }, 2);
    expect(rows).toEqual([{ stepId: "canceled", attempt: 2, status: "canceled" }, { stepId: "badTime", attempt: 2, status: "success" }]);
    expect(stepRowsOf(undefined, 1)).toEqual([]);
    expect(stepRowsOf([1, 2], 1)).toEqual([]);
  });

  it("folds a foreach step (an array of results) into one row: first start, last end, failed when any failed", () => {
    const rows = stepRowsOf({
      each: [{ status: "success", startedAt: ms(1), endedAt: ms(2) }, { status: "failed", error: new TypeError("boom"), startedAt: ms(2), endedAt: ms(5) }, { status: "success", startedAt: ms(3), endedAt: ms(4) }],
      ok: [{ status: "success", startedAt: ms(1), endedAt: ms(2) }, { status: "running", startedAt: ms(2) }],
      none: [],
    }, 1);
    expect(rows).toEqual([
      { stepId: "each", attempt: 1, status: "failed", startedAt: at(1), endedAt: at(5), errorCode: "TypeError" },
      { stepId: "ok", attempt: 1, status: "running", startedAt: at(1), endedAt: at(2) },
    ]);
  });
});

describe("writeSteps", () => {
  it("writes at the run's attempt, and a resumed run does not copy the earlier attempt's unchanged steps", async () => {
    const s = memoryRunStore();
    await s.start(run());
    const first = { plan: { status: "success", startedAt: ms(1), endedAt: ms(2) }, gate: { status: "suspended", startedAt: ms(2), suspendedAt: ms(3) } };
    expect((await writeSteps(s, "p1", "r1", first))?.attempt).toBe(1);
    await s.finish("p1", "r1", { status: "suspended", finishedAt: at(3) });
    await s.resume("p1", "r1");
    await writeSteps(s, "p1", "r1", { ...first, gate: { status: "success", startedAt: ms(2), endedAt: ms(9) }, finish: { status: "success", startedAt: ms(9), endedAt: ms(10) } });
    expect(await s.steps("p1", "r1")).toEqual([
      { stepId: "plan", attempt: 1, status: "success", startedAt: at(1), endedAt: at(2) },
      { stepId: "gate", attempt: 1, status: "suspended", startedAt: at(2) },
      { stepId: "gate", attempt: 2, status: "success", startedAt: at(2), endedAt: at(9) },
      { stepId: "finish", attempt: 2, status: "success", startedAt: at(9), endedAt: at(10) },
    ]);
  });

  it("writes nothing and returns undefined for a run that is not this project's", async () => {
    const s = memoryRunStore();
    await s.start(run());
    expect(await writeSteps(s, "p2", "r1", { plan: { status: "success" } })).toBeUndefined();
    expect(await s.steps("p1", "r1")).toEqual([]);
  });
});

describe("step tracker", () => {
  it("a poll writes the live steps and stamps the heartbeat, so the abandon sweep leaves a long live run alone", async () => {
    let now = T0;
    const s = memoryRunStore({ clock: () => now });
    const tracker = createStepTracker({ store: s, clock: () => now });
    await s.start(run());
    tracker.track({ projectId: "p1", runId: "r1", read: async () => ({ plan: { status: "running", startedAt: ms(0) } }) });
    now = at(40);
    await tracker.poll();
    expect(await s.abandonStale({ before: at(10), now, stopReason: "abandoned_no_heartbeat", limit: 10 })).toEqual([]);
    expect(await s.steps("p1", "r1")).toEqual([{ stepId: "plan", attempt: 1, status: "running", startedAt: at(0) }]);
    tracker.stop();
  });

  it("stops beating a run that is no longer running, and one tracked longer than the live cap", async () => {
    let now = T0;
    const s = memoryRunStore({ clock: () => now });
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const tracker = createStepTracker({ store: s, clock: () => now, maxLiveMs: 60 * 60_000 });
    await s.start(run());
    await s.start(run({ runId: "r2" }));
    const read = vi.fn(async () => ({ plan: { status: "running", startedAt: ms(0) } }));
    tracker.track({ projectId: "p1", runId: "r1", read });
    tracker.track({ projectId: "p1", runId: "r2", read });
    await s.abandonStale({ before: at(1), now: at(1), stopReason: "abandoned_no_heartbeat", limit: 1 }); // r1 only
    await tracker.poll();
    expect(tracker.size()).toBe(1);
    now = at(61);
    await tracker.poll();
    expect(tracker.size()).toBe(0);
    expect(read).toHaveBeenCalledTimes(2); // r2 is past the cap before it is read again
    expect(info.mock.calls.map((c) => String(c[0])).join("\n")).toContain("run_steps_live_cap");
    tracker.stop();
  });

  it("untrack waits for a poll in flight, so a late poll never overwrites the final rows", async () => {
    const s = memoryRunStore();
    const tracker = createStepTracker({ store: s });
    await s.start(run());
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    tracker.track({ projectId: "p1", runId: "r1", read: async () => { await gate; return { plan: { status: "running", startedAt: ms(0) } }; } });
    const polling = tracker.poll();
    const untracked = tracker.untrack("r1").then(() => "done");
    release();
    expect(await untracked).toBe("done");
    await polling;
    await writeSteps(s, "p1", "r1", { plan: { status: "success", startedAt: ms(0), endedAt: ms(1) } });
    await tracker.poll();
    expect(await s.steps("p1", "r1")).toEqual([{ stepId: "plan", attempt: 1, status: "success", startedAt: at(0), endedAt: at(1) }]);
    tracker.stop();
  });

  it("a read or store that throws is logged by class and code only, and the run stays tracked", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = memoryRunStore();
    const tracker = createStepTracker({ store: s });
    await s.start(run());
    tracker.track({ projectId: "p1", runId: "r1", read: async () => { throw Object.assign(new Error("snapshot for someone@example.com"), { code: "ECONNRESET" }); } });
    await tracker.poll();
    expect(tracker.size()).toBe(1);
    const lines = warn.mock.calls.map((c) => String(c[0])).join("\n");
    expect(lines).toContain("ECONNRESET");
    expect(lines).not.toContain("example.com");
    tracker.stop();
  });

  it("polls on an unref'd timer that starts with the first tracked run and stops when none is left", async () => {
    vi.useFakeTimers();
    try {
      const s = memoryRunStore();
      await s.start(run());
      const tracker = createStepTracker({ store: s, everyMs: 1000 });
      const read = vi.fn(async () => ({ plan: { status: "running", startedAt: ms(0) } }));
      await vi.advanceTimersByTimeAsync(5000);
      tracker.track({ projectId: "p1", runId: "r1", read });
      await vi.advanceTimersByTimeAsync(2500);
      expect(read).toHaveBeenCalledTimes(2);
      await tracker.untrack("r1");
      await vi.advanceTimersByTimeAsync(5000);
      expect(read).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
      tracker.stop();
    } finally { vi.useRealTimers(); }
  });
});

describe("snapshotReader", () => {
  it("reads only the steps field of this run, without nested workflows, and is undefined without a Mastra", async () => {
    const getWorkflowRunById = vi.fn(async () => ({ steps: { plan: { status: "running" } } }));
    const getWorkflowById = vi.fn(() => ({ getWorkflowRunById }));
    const read = snapshotReader({ getWorkflowById }, "w", "r1")!;
    expect(await read()).toEqual({ plan: { status: "running" } });
    expect(getWorkflowById).toHaveBeenCalledWith("w");
    expect(getWorkflowRunById).toHaveBeenCalledWith("r1", { fields: ["steps"], withNestedWorkflows: false });
    expect(snapshotReader(undefined, "w", "r1")).toBeUndefined();
    expect(snapshotReader({}, "w", "r1")).toBeUndefined();
  });
});

describe("run_steps retention", () => {
  it("drops step rows older than 30 days by end, start, then run start, in batches, and keeps the rest", async () => {
    const s = memoryRunStore();
    const old = new Date(T0.getTime() - 40 * 86_400_000);
    await s.start(run({ runId: "old", startedAt: old }));
    await s.start(run({ runId: "new" }));
    await s.putSteps("p1", "old", [
      { stepId: "a", attempt: 1, status: "success", startedAt: old, endedAt: old },
      { stepId: "b", attempt: 1, status: "running", startedAt: old },
      { stepId: "c", attempt: 1, status: "canceled" },
      { stepId: "d", attempt: 1, status: "success", startedAt: old, endedAt: at(0) }, // ended inside the window: kept
    ]);
    await s.putSteps("p1", "new", [{ stepId: "a", attempt: 1, status: "success", startedAt: at(0), endedAt: at(1) }]);
    const prune = vi.spyOn(s, "pruneSteps");
    const r = await runStepsPrunable(s, () => T0, RUN_STEPS_RETENTION_DAYS, 2).prune({ maxRows: 100 });
    expect(r).toEqual([{ domain: "app", table: "run_steps", deleted: 3, done: true }]);
    expect(prune).toHaveBeenCalledWith({ before: new Date(T0.getTime() - 30 * 86_400_000), limit: 2 });
    expect((await s.steps("p1", "old")).map((x) => x.stepId)).toEqual(["d"]);
    expect(await s.steps("p1", "new")).toHaveLength(1);
  });

  it("stops at maxRows and says it is not done", async () => {
    const s = memoryRunStore();
    const old = new Date(T0.getTime() - 40 * 86_400_000);
    await s.start(run({ runId: "old", startedAt: old }));
    await s.putSteps("p1", "old", ["a", "b", "c"].map((stepId) => ({ stepId, attempt: 1, status: "success" as const, endedAt: old })));
    expect(await runStepsPrunable(s, () => T0, 30, 2).prune({ maxRows: 2 })).toEqual([{ domain: "app", table: "run_steps", deleted: 2, done: false }]);
    await expect(s.pruneSteps({ before: T0, limit: 0 })).rejects.toThrow();
  });
});
