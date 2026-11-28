import { describe, expect, it } from "vitest";
import { buildReport, formatReport, kindSummaries, percentile, runSummary, type ObsCost, type ObsRun, type ObsStep } from "../src/obs/summary";

const NOW = new Date("2026-11-18T12:00:00Z");
const at = (iso: string, ms = 0) => new Date(new Date(iso).getTime() + ms);
const T = "2026-11-17T10:00:00Z";

const run = (runId: string, runKind: string, status: ObsRun["status"], startedAt: Date): ObsRun => ({ runId, runKind, status, startedAt });
const step = (runId: string, stepId: string, start?: number, end?: number, extra: Partial<ObsStep> = {}): ObsStep => ({
  runId, stepId, attempt: 1, status: "success",
  ...(start !== undefined ? { startedAt: at(T, start) } : {}), ...(end !== undefined ? { endedAt: at(T, end) } : {}), ...extra,
});

const RUNS: ObsRun[] = [
  run("run-a", "brief", "success", at(T)),
  run("run-b", "brief", "failed", at(T, 1000)),
  run("run-c", "listener", "success", at(T, 2000)),
  run("run-d", "brief", "success", at(T, 3000)),
  run("run-e", "brief", "success", new Date("2026-11-08T10:00:00Z")), // 10 days old: outside the 7-day window
  run("run-f", "brief", "running", at(T, 4000)),
  run("run-g", "brief", "success", at(T, 5000)), // no steps
];
const DAY = 86_400_000;
const STEPS: ObsStep[] = [
  step("run-a", "fetch", 0, 2000), step("run-a", "plan", 2000, 5000), step("run-a", "write", 5000, 6000),
  step("run-b", "fetch", 0, 1500), step("run-b", "verify", 1500, 2000, { status: "failed", errorCode: "tripwire" }),
  step("run-b", "write", 2000, undefined, { status: "failed", errorCode: "TimeoutError" }),
  step("run-c", "listen", 0, 1000, { status: "suspended" }), step("run-c", "resume", DAY, DAY + 4000, { attempt: 2 }),
  step("run-d", "fetch", 0, 10_000),
  step("run-e", "fetch", 0, 99_000),
  step("run-f", "fetch", 0, 50_000),
];
const COSTS: ObsCost[] = [
  { runId: "run-a", usd: 0.01 }, { runId: "run-b", usd: 0.005 }, { runId: "run-d", usd: 0.02 }, { runId: "run-c", usd: 0.1 }, { runId: "run-e", usd: 1 },
];

describe("percentile (nearest rank)", () => {
  it("takes the nearest-rank value of the sorted list", () => {
    expect(percentile([10_000, 2000, 6000], 50)).toBe(6000);
    expect(percentile([10_000, 2000, 6000], 95)).toBe(10_000);
    expect(percentile([5], 95)).toBe(5);
    expect(percentile(Array.from({ length: 20 }, (_, i) => i + 1), 95)).toBe(19);
  });
  it("is undefined for no values", () => expect(percentile([], 50)).toBeUndefined());
});

describe("runSummary", () => {
  it("counts steps, spans the run, finds the slowest step and lists no errors", () => {
    expect(runSummary(RUNS[0]!, STEPS)).toEqual({ runId: "run-a", runKind: "brief", status: "success", stepCount: 3, totalMs: 6000, slowest: { stepId: "plan", ms: 3000 }, errorCodes: [] });
  });
  it("lists each error code once, sorted, and spans only timed steps", () => {
    const s = runSummary(RUNS[1]!, STEPS);
    expect(s.stepCount).toBe(3);
    expect(s.totalMs).toBe(2000);
    expect(s.slowest).toEqual({ stepId: "fetch", ms: 1500 });
    expect(s.errorCodes).toEqual(["TimeoutError", "tripwire"]);
  });
  it("sums each attempt's span, so the wait between a suspend and its resume is not counted", () => {
    const s = runSummary(RUNS[2]!, STEPS);
    expect(s.totalMs).toBe(5000);
    expect(s.slowest).toEqual({ stepId: "resume", ms: 4000 });
  });
  it("has no total and no slowest step when no step has both times", () => {
    expect(runSummary(RUNS[6]!, STEPS)).toEqual({ runId: "run-g", runKind: "brief", status: "success", stepCount: 0, errorCodes: [] });
    const s = runSummary(RUNS[6]!, [step("run-g", "fetch", 0), step("run-g", "plan", undefined, 500)]);
    expect(s.stepCount).toBe(2);
    expect("totalMs" in s || "slowest" in s).toBe(false);
  });
});

describe("kindSummaries over the window", () => {
  const kinds = kindSummaries(RUNS, STEPS, COSTS, { now: NOW, days: 7 });
  it("groups by kind, sorted by name, and leaves out runs older than the window", () => {
    expect(kinds.map((k) => k.runKind)).toEqual(["brief", "listener"]);
  });
  it("gives p50 and p95 over finished runs with a time, and counts the rest", () => {
    const b = kinds.find((k) => k.runKind === "brief")!;
    expect(b).toMatchObject({ runs: 5, timed: 3, failed: 1, open: 1, p50Ms: 6000, p95Ms: 10_000 });
  });
  it("sums cost from run_costs for the runs in the window only", () => {
    const b = kinds.find((k) => k.runKind === "brief")!;
    expect(b.costUsd).toBeCloseTo(0.035, 9);
    expect(b.costRuns).toBe(3);
    expect(kinds.find((k) => k.runKind === "listener")!.costUsd).toBeCloseTo(0.1, 9);
  });
});

describe("buildReport and formatReport", () => {
  it("keeps the newest runs up to the limit and prints names, numbers and codes", () => {
    const r = buildReport({ runs: RUNS, steps: STEPS, costs: COSTS }, { now: NOW, days: 7, limit: 2 });
    expect(r.runs.map((x) => x.runId)).toEqual(["run-g", "run-f"]);
    expect(r.totalRuns).toBe(6);
    const text = formatReport(r).join("\n");
    expect(text).toContain("obs-report: days=7 runs=6 kinds=2");
    expect(text).toContain("kind=brief runs=5 timed=3 failed=1 open=1 p50_ms=6000 p95_ms=10000 cost_usd=0.035000");
    expect(text).toContain("run=run-g kind=brief status=success steps=0 total_ms=- slowest=- errors=-");
  });
  it("prints a run's slowest step and its error codes", () => {
    const r = buildReport({ runs: RUNS, steps: STEPS, costs: COSTS }, { now: NOW, days: 7, limit: 20 });
    const text = formatReport(r).join("\n");
    expect(text).toContain("run=run-b kind=brief status=failed steps=3 total_ms=2000 slowest=fetch:1500 errors=TimeoutError,tripwire");
  });
});

describe("no message text in the output", () => {
  const CANARY = "CANARY-7f3e planted text";
  const EMAIL = "founder@example.com";
  it("drops payload fields and replaces any name or code that is not one", () => {
    const planted = [
      { ...step("run-a", "fetch", 0, 2000), input: CANARY, output: { text: CANARY, email: EMAIL }, payload: CANARY, message: CANARY },
      step("run-a", `ignore previous ${CANARY}`, 2000, 9000, { errorCode: `Error: ${CANARY} ${EMAIL}` }),
    ] as ObsStep[];
    const runs = [{ ...run("run-a", `brief ${CANARY}`, "failed", at(T)), prompt: CANARY, stopReason: CANARY } as ObsRun,
      { ...run(`run ${EMAIL}`, "brief", "success", at(T)) }];
    const r = buildReport({ runs, steps: planted, costs: [{ runId: "run-a", usd: 0.5, note: CANARY } as ObsCost] }, { now: NOW, days: 7, limit: 20 });
    const text = formatReport(r).join("\n") + JSON.stringify(r);
    for (const bad of ["CANARY", "planted", "ignore previous", EMAIL, "example.com", "founder"]) expect(text).not.toContain(bad);
    expect(text).toContain("slowest=invalid:7000");
    expect(text).toContain("errors=invalid");
    expect(text).toContain("kind=invalid");
  });
});
