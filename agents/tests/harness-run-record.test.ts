import { Mastra } from "@mastra/core/mastra";
import { RequestContext } from "@mastra/core/request-context";
import { InMemoryStore } from "@mastra/core/storage";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { RUN_TRIGGER_KEY, mapStatus, resumeWithRecord, runRecordOptions, stopReasonOf, type RunRecordDeps } from "../src/harness/run-record";
import { createStepTracker } from "../src/harness/run-steps";
import type { RunStore } from "../src/harness/store";
import { memoryRunStore } from "../src/harness/store-memory";
import { packRefFor } from "../src/registry/classes/run-class";
import type { BusinessClass } from "../src/registry/classes/schema";
import { classReader } from "./helpers/class-packs";

const T0 = new Date("2026-11-18T10:00:00Z");
const Out = z.object({ status: z.string(), stopReason: z.string().optional(), counts: z.record(z.string(), z.number()) });

/** A planted workflow: one gate that suspends until approved, then a finish that returns a stop reason and counts. */
function planted(rec: RunRecordDeps | undefined, opts: { gate?: boolean; fail?: boolean; stopReason?: string } = {}) {
  const gate = createStep({
    id: "gate", inputSchema: z.object({ projectId: z.string() }), outputSchema: z.object({ projectId: z.string() }),
    resumeSchema: z.object({ approve: z.boolean() }),
    execute: async ({ inputData, resumeData, suspend }) => {
      if (opts.gate && !resumeData) return suspend({ gate: "quote" }) as never;
      return inputData;
    },
  });
  const finish = createStep({
    id: "finish", inputSchema: z.object({ projectId: z.string() }), outputSchema: Out,
    execute: async () => {
      if (opts.fail) throw new Error("boom with idea text that must not be logged");
      return { status: "done", stopReason: opts.stopReason ?? "baseline_run", counts: { no_url: 2, notAReason: 3, baseline_run: 1 } };
    },
  });
  return createWorkflow({ id: "plantedRun", inputSchema: z.object({ projectId: z.string() }), outputSchema: Out, options: runRecordOptions(rec, { runKind: "planted", trigger: "founder" }) })
    .then(gate).then(finish).commit();
}

const mastraFor = (wf: ReturnType<typeof planted>) => new Mastra({ workflows: { plantedRun: wf }, storage: new InMemoryStore(), logger: false });

function throwingStore(): RunStore {
  const no = async () => { throw Object.assign(new Error("db down"), { code: "ECONNREFUSED" }); };
  return { start: no, finish: no, resume: no, get: no, list: no, putSteps: no, steps: no, cost: no };
}

afterEach(() => vi.restoreAllMocks());

describe("H2 run record", () => {
  it("records start, suspend, resume (attempt 2) and finish on a real Mastra run", async () => {
    const store = memoryRunStore();
    const rec = { store, clock: () => T0 };
    const m = mastraFor(planted(rec, { gate: true }));
    const run = await m.getWorkflow("plantedRun").createRun();
    const first = await run.start({ inputData: { projectId: "p1" } });
    expect(first.status).toBe("suspended");
    let row = await store.get("p1", run.runId);
    expect(row).toMatchObject({ status: "suspended", workflowId: "plantedRun", runKind: "planted", trigger: "founder", attempt: 1 });
    expect(row?.finishedAt).toBeUndefined();

    await resumeWithRecord(rec, { projectId: "p1", runId: run.runId }, async () => {
      const again = await m.getWorkflow("plantedRun").createRun({ runId: run.runId });
      expect((await again.resume({ step: "gate", resumeData: { approve: true } })).status).toBe("success");
    });
    row = await store.get("p1", run.runId);
    expect(row).toMatchObject({ status: "success", attempt: 2, stopReason: "baseline_run", counts: { reasons: { no_url: 2, baseline_run: 1 } } });
    expect(row?.finishedAt).toEqual(T0);
  });

  it("C4: the pack ref reader gets the run kind; an undefined ref writes the row without one", async () => {
    const store = memoryRunStore();
    const packRef = vi.fn(async () => undefined);
    const m = mastraFor(planted({ store, clock: () => T0, packRef }));
    const run = await m.getWorkflow("plantedRun").createRun();
    await run.start({ inputData: { projectId: "p1" } });
    expect(packRef).toHaveBeenCalledWith("p1", "planted");
    const row = await store.get("p1", run.runId);
    expect(row?.status).toBe("success");
    expect(row?.packRef).toBeUndefined();
  });

  it("C3: writes the project's class pack ref at start; a null class is backfilled and writes b2c@1; a resume keeps the first ref", async () => {
    const store = memoryRunStore();
    const classes: Record<string, BusinessClass | null> = { pb: "b2b", pn: null };
    const projects = classReader(classes);
    const rec: RunRecordDeps = { store, clock: () => T0, packRef: (p, kind) => packRefFor({ projects }, p, kind) };
    const m = mastraFor(planted(rec, { gate: true }));
    const b = await m.getWorkflow("plantedRun").createRun();
    await b.start({ inputData: { projectId: "pb" } });
    expect((await store.get("pb", b.runId))?.packRef).toBe("b2b@1");
    const n = await m.getWorkflow("plantedRun").createRun();
    await n.start({ inputData: { projectId: "pn" } });
    expect((await store.get("pn", n.runId))?.packRef).toBe("b2c@1");

    classes.pb = "b2b2c"; // the class changes while the run waits: the resumed run keeps the ref it started under
    await resumeWithRecord(rec, { projectId: "pb", runId: b.runId }, async () => {
      const again = await m.getWorkflow("plantedRun").createRun({ runId: b.runId });
      expect((await again.resume({ step: "gate", resumeData: { approve: true } })).status).toBe("success");
    });
    expect(await store.get("pb", b.runId)).toMatchObject({ status: "success", attempt: 2, packRef: "b2b@1" });
  });

  it("C3: a class read that throws, or a malformed ref, still writes the run row, without a pack ref", async () => {
    const store = memoryRunStore();
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const packRef of [async () => { throw new Error("db down"); }, async () => "not a ref"]) {
      const m = mastraFor(planted({ store, clock: () => T0, packRef }));
      const run = await m.getWorkflow("plantedRun").createRun();
      expect((await run.start({ inputData: { projectId: "p1" } })).status).toBe("success");
      const row = await store.get("p1", run.runId);
      expect(row?.status).toBe("success");
      expect(row?.packRef).toBeUndefined();
    }
    log.mockRestore();
  });

  it("takes the trigger from the request context when it is a known trigger", async () => {
    const store = memoryRunStore();
    const m = mastraFor(planted({ store }));
    const ctx = new RequestContext();
    ctx.set(RUN_TRIGGER_KEY, "schedule");
    const run = await m.getWorkflow("plantedRun").createRun();
    await run.start({ inputData: { projectId: "p1" }, requestContext: ctx });
    expect((await store.get("p1", run.runId))?.trigger).toBe("schedule");

    const bad = new RequestContext();
    bad.set(RUN_TRIGGER_KEY, "someone@example.com");
    const run2 = await m.getWorkflow("plantedRun").createRun();
    await run2.start({ inputData: { projectId: "p1" }, requestContext: bad });
    expect((await store.get("p1", run2.runId))?.trigger).toBe("founder");
  });

  it("writes unknown for a stop reason that is not a P1 reason id", async () => {
    const store = memoryRunStore();
    const m = mastraFor(planted({ store }, { stopReason: "Some Free Text" }));
    const run = await m.getWorkflow("plantedRun").createRun();
    await run.start({ inputData: { projectId: "p1" } });
    expect((await store.get("p1", run.runId))?.stopReason).toBe("unknown");
  });

  it("marks a thrown run failed with no error text in the row", async () => {
    const store = memoryRunStore();
    const m = mastraFor(planted({ store }, { fail: true }));
    const run = await m.getWorkflow("plantedRun").createRun();
    expect((await run.start({ inputData: { projectId: "p1" } })).status).toBe("failed");
    const row = await store.get("p1", run.runId);
    expect(row?.status).toBe("failed");
    expect(JSON.stringify(row)).not.toContain("idea text");
  });

  it("a throwing store leaves the run green and logs only the error class and code", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rec = { store: throwingStore() };
    const m = mastraFor(planted(rec, { gate: true }));
    const run = await m.getWorkflow("plantedRun").createRun();
    expect((await run.start({ inputData: { projectId: "p1" } })).status).toBe("suspended");
    await resumeWithRecord(rec, { projectId: "p1", runId: run.runId }, async () => {
      const again = await m.getWorkflow("plantedRun").createRun({ runId: run.runId });
      expect((await again.resume({ step: "gate", resumeData: { approve: true } })).status).toBe("success");
    });
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => l.includes("harness.run_record") && l.includes("ECONNREFUSED"))).toBe(true);
    expect(lines.join("\n")).not.toContain("db down");
  });

  it("records nothing without deps and nothing when the input has no project id", async () => {
    const m = mastraFor(planted(undefined));
    const run = await m.getWorkflow("plantedRun").createRun();
    expect((await run.start({ inputData: { projectId: "p1" } })).status).toBe("success");

    vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = memoryRunStore();
    const start = vi.spyOn(store, "start");
    const opts = runRecordOptions({ store }, { runKind: "x" });
    await opts.onStart({ runId: "r1", workflowId: "w", getInitData: () => ({ url: "https://x.test" }) } as never);
    expect(start).not.toHaveBeenCalled();
  });

  it("a failed resume puts the row back to suspended and rethrows", async () => {
    const store = memoryRunStore();
    const rec = { store, clock: () => T0 };
    await store.start({ runId: "r1", projectId: "p1", workflowId: "w", runKind: "k", trigger: "founder", startedAt: T0 });
    await store.finish("p1", "r1", { status: "suspended", finishedAt: T0 });
    await expect(resumeWithRecord(rec, { projectId: "p1", runId: "r1" }, async () => { throw new Error("nope"); })).rejects.toThrow("nope");
    expect(await store.get("p1", "r1")).toMatchObject({ status: "suspended", attempt: 2 });
  });

  it("H3: writes a run_steps row per step and attempt on a real run, the resumed gate at attempt 2", async () => {
    const store = memoryRunStore();
    const rec = { store, clock: () => T0 };
    const m = mastraFor(planted(rec, { gate: true }));
    const run = await m.getWorkflow("plantedRun").createRun();
    await run.start({ inputData: { projectId: "p1" } });
    expect((await store.steps("p1", run.runId)).map((s) => [s.stepId, s.attempt, s.status])).toEqual([["gate", 1, "suspended"]]);
    await resumeWithRecord(rec, { projectId: "p1", runId: run.runId }, async () => {
      await (await m.getWorkflow("plantedRun").createRun({ runId: run.runId })).resume({ step: "gate", resumeData: { approve: true } });
    });
    const steps = await store.steps("p1", run.runId);
    expect(steps.map((s) => [s.stepId, s.attempt, s.status]).sort()).toEqual([["finish", 2, "success"], ["gate", 1, "suspended"], ["gate", 2, "success"]]);
    for (const s of steps) expect(s.startedAt).toBeInstanceOf(Date);
    expect(steps.find((s) => s.stepId === "finish")?.endedAt).toBeInstanceOf(Date);
  });

  it("H3: a failed step keeps its error class and never its message", async () => {
    const store = memoryRunStore();
    const m = mastraFor(planted({ store }, { fail: true }));
    const run = await m.getWorkflow("plantedRun").createRun();
    await run.start({ inputData: { projectId: "p1" } });
    const steps = await store.steps("p1", run.runId);
    expect(steps.map((s) => [s.stepId, s.status, s.errorCode]).sort()).toEqual([["finish", "failed", "Error"], ["gate", "success", undefined]]);
    expect(JSON.stringify(steps)).not.toContain("idea text");
  });

  it("H3: a tracked live run writes its running step mid-run (the heartbeat), and the sweep's abandoned row survives onFinish", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const store = memoryRunStore();
    const tracker = createStepTracker({ store });
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    const slow = createStep({ id: "slow", inputSchema: z.object({ projectId: z.string() }), outputSchema: Out, execute: async () => { await held; return { status: "done", counts: {} }; } });
    const wf = createWorkflow({ id: "plantedRun", inputSchema: z.object({ projectId: z.string() }), outputSchema: Out, options: runRecordOptions({ store, tracker }, { runKind: "planted" }) }).then(slow).commit();
    const m = new Mastra({ workflows: { plantedRun: wf }, storage: new InMemoryStore(), logger: false });
    const run = await m.getWorkflow("plantedRun").createRun();
    const done = run.start({ inputData: { projectId: "p1" } });
    await vi.waitFor(async () => { await tracker.poll(); expect((await store.steps("p1", run.runId)).map((s) => [s.stepId, s.status])).toEqual([["slow", "running"]]); });
    expect(tracker.size()).toBe(1);

    await store.abandonStale({ before: new Date(Date.now() + 60_000), now: new Date(), stopReason: "abandoned_no_heartbeat", limit: 10 });
    release();
    expect((await done).status).toBe("success");
    expect(await store.get("p1", run.runId)).toMatchObject({ status: "abandoned", stopReason: "abandoned_no_heartbeat" });
    expect((await store.steps("p1", run.runId)).map((s) => [s.stepId, s.status])).toEqual([["slow", "success"]]);
    expect(tracker.size()).toBe(0);
    expect(info.mock.calls.map((c) => String(c[0])).join("\n")).toContain("run_finished_after_abandon");
    tracker.stop();
  });

  it("H3: a resume with a reader is tracked again until it finishes", async () => {
    const store = memoryRunStore();
    const tracker = createStepTracker({ store });
    const track = vi.spyOn(tracker, "track");
    const rec = { store, tracker };
    await store.start({ runId: "r1", projectId: "p1", workflowId: "w", runKind: "k", trigger: "founder", startedAt: T0 });
    await store.finish("p1", "r1", { status: "suspended", finishedAt: T0 });
    const read = async () => ({});
    await resumeWithRecord(rec, { projectId: "p1", runId: "r1", read }, async () => {
      expect(tracker.size()).toBe(1);
    });
    expect(track).toHaveBeenCalledWith({ projectId: "p1", runId: "r1", read });
    await expect(resumeWithRecord(rec, { projectId: "p1", runId: "r1", read }, async () => { throw new Error("nope"); })).rejects.toThrow("nope");
    expect(tracker.size()).toBe(0);
    tracker.stop();
  });

  it("maps Mastra statuses and inner result statuses", () => {
    expect(mapStatus("success", { status: "done" })).toBe("success");
    expect(mapStatus("success", { status: "cancelled" })).toBe("cancelled");
    expect(mapStatus("success", { status: "failed" })).toBe("failed");
    expect(mapStatus("bailed", undefined)).toBe("success");
    expect(mapStatus("tripwire", undefined)).toBe("failed");
    expect(mapStatus("waiting", undefined)).toBe("suspended");
    expect(mapStatus("paused", undefined)).toBe("suspended");
    expect(mapStatus("canceled", undefined)).toBe("cancelled");
    expect(mapStatus("running", undefined)).toBeUndefined();
    expect(mapStatus("pending", undefined)).toBeUndefined();
  });

  it("stop reason is a reason id, unknown, or nothing", () => {
    expect(stopReasonOf({ stopReason: "no_url" })).toBe("no_url");
    expect(stopReasonOf({ stopReason: "free text" })).toBe("unknown");
    expect(stopReasonOf({ reason: "no_url" })).toBe("no_url");
    expect(stopReasonOf({ status: "done" })).toBeUndefined();
    expect(stopReasonOf(undefined)).toBeUndefined();
  });
});
