// A3 re-run: a failed first run, or one left running past FIRST_RUN_STALE_MS, can be claimed again, through the retry path only.
// Fakes only: no network, no model, no database (tests/first-run-pg.test.ts covers the pg claim).
import { describe, expect, it } from "vitest";
import { createFirstRun, FIRST_RUN_STALE_MS, memoryFirstRunStore, type FirstRunDeps } from "../src/projects/first-run";

const P = "proj-u1";
const T0 = new Date(Date.UTC(2026, 10, 19, 9, 0));
const after = (ms: number) => new Date(T0.getTime() + ms);
const cutOff = (at: Date) => new Date(at.getTime() - FIRST_RUN_STALE_MS);
const failedSteps = { seed: { state: "failed" as const, code: "error" }, crawl: { state: "done" as const }, gsc: { state: "done" as const } };

function deps(over: Partial<FirstRunDeps> = {}) {
  const calls = { seed: 0, crawl: 0, gsc: 0 };
  const d: FirstRunDeps = {
    store: memoryFirstRunStore(),
    allowed: async () => true,
    classes: async () => ({ cls: "b2c", packRef: "b2c@1", allowed: new Set(["gsc"]) }),
    projects: { businessClass: async () => "b2c" },
    onboardingFinalized: async () => true,
    seed: async () => { calls.seed++; return "done"; },
    crawl: async () => { calls.crawl++; return { status: "no_site" }; },
    gscProperty: async () => "sc-domain:habito.app",
    pullGsc: async () => { calls.gsc++; return { status: "ok", id: "g1", queries: 1, pages: 1, sitemaps: 0, inspections: 0, inspectionErrors: 0 }; },
    clock: () => T0,
    ...over,
  };
  return { d, calls };
}

/** A run whose seed step fails the first time: the row ends failed. `fail.on = false` lets the next run pass. */
function failingOnce() {
  const fail = { on: true };
  const x = deps();
  x.d.seed = async () => { x.calls.seed++; if (fail.on) throw new Error("db down"); return "done"; };
  return { ...x, fail };
}

async function kickAndWait(fr: ReturnType<typeof createFirstRun>, retry = false) {
  const r = await fr.kick(P, retry ? { retry: true } : undefined);
  if (r.status === "started") await r.done;
  return r;
}

describe("memory store: retry claims", () => {
  it("the stale threshold is named and is the 30 minutes the status read uses", () => {
    expect(FIRST_RUN_STALE_MS).toBe(30 * 60_000);
  });

  it("a retry claim takes over a failed row and resets it to a fresh running row under the new pack ref", async () => {
    const s = memoryFirstRunStore();
    await s.claim(P, T0, "b2c@1");
    await s.finish(P, "failed", failedSteps, after(60_000), T0);
    const at = after(120_000);
    expect(await s.claim(P, at, "b2b@1", cutOff(at))).toBe(true);
    expect(await s.get(P)).toEqual({ projectId: P, status: "running", steps: {}, startedAt: at, packRef: "b2b@1" });
  });

  it("a claim without the retry cut-off still refuses a failed row", async () => {
    const s = memoryFirstRunStore();
    await s.claim(P, T0);
    await s.finish(P, "failed", failedSteps, after(1), T0);
    expect(await s.claim(P, after(2))).toBe(false);
  });

  it("a retry takes over a running row only once it is older than the cut-off, and never a done row", async () => {
    const s = memoryFirstRunStore();
    await s.claim(P, T0);
    const young = after(FIRST_RUN_STALE_MS - 1);
    expect(await s.claim(P, young, undefined, cutOff(young))).toBe(false);
    const old = after(FIRST_RUN_STALE_MS + 1);
    expect(await s.claim(P, old, undefined, cutOff(old))).toBe(true);
    await s.finish(P, "done", {}, after(FIRST_RUN_STALE_MS + 2), old);
    const later = after(10 * FIRST_RUN_STALE_MS);
    expect(await s.claim(P, later, undefined, cutOff(later))).toBe(false);
  });

  it("two retry claims at once on a failed row: exactly one wins", async () => {
    const s = memoryFirstRunStore();
    await s.claim(P, T0);
    await s.finish(P, "failed", failedSteps, after(1), T0);
    const at = after(2);
    expect((await Promise.all([s.claim(P, at, undefined, cutOff(at)), s.claim(P, at, undefined, cutOff(at))])).filter(Boolean)).toHaveLength(1);
  });

  it("a finish from an earlier claim never overwrites the run that took over", async () => {
    const s = memoryFirstRunStore();
    await s.claim(P, T0);
    const at = after(FIRST_RUN_STALE_MS + 1);
    await s.claim(P, at, undefined, cutOff(at));
    await s.finish(P, "failed", failedSteps, after(FIRST_RUN_STALE_MS + 2), T0); // the stale run wakes up late
    expect((await s.get(P))?.status).toBe("running");
    await s.finish(P, "done", {}, after(FIRST_RUN_STALE_MS + 3), at);
    expect((await s.get(P))?.status).toBe("done");
  });
});

describe("first run kick: retry", () => {
  it("a retry kick after a failed run starts it again; the status reads failed, then done", async () => {
    const { d, calls, fail } = failingOnce();
    const fr = createFirstRun(d);
    await kickAndWait(fr);
    expect((await fr.status(P)).status).toBe("failed");
    fail.on = false;
    expect((await kickAndWait(fr, true)).status).toBe("started");
    expect(calls).toMatchObject({ seed: 2, crawl: 2, gsc: 2 });
    expect((await fr.status(P)).status).toBe("done");
  });

  it("a plain kick (finalize, class pick, class change) after a failed run still answers already", async () => {
    const { d, calls } = failingOnce();
    const fr = createFirstRun(d);
    await kickAndWait(fr);
    expect((await fr.kick(P)).status).toBe("already");
    expect(calls.seed).toBe(1);
  });

  it("a retry kick on a done run, or on a run still inside the stale window, answers already", async () => {
    const fa = createFirstRun(deps().d);
    await kickAndWait(fa);
    expect((await fa.kick(P, { retry: true })).status).toBe("already");
    let now = T0;
    const fb = createFirstRun(deps({ clock: () => now, crawl: () => new Promise(() => {}) }).d);
    await fb.kick(P);
    now = after(FIRST_RUN_STALE_MS - 1);
    expect((await fb.kick(P, { retry: true })).status).toBe("already");
  });

  it("a retry kick on a stale running run starts a new one, and the stale run's late finish is dropped", async () => {
    let now = T0;
    let releaseOld!: () => void;
    const oldGate = new Promise<void>((r) => { releaseOld = r; });
    let first = true;
    const { d } = deps({ clock: () => now, crawl: async () => { if (first) { first = false; await oldGate; return { status: "error", message: "x" }; } return { status: "no_site" }; } });
    const fr = createFirstRun(d);
    const old = await fr.kick(P);
    now = after(FIRST_RUN_STALE_MS + 1);
    expect(await fr.status(P)).toMatchObject({ status: "failed", code: "stale" });
    expect((await kickAndWait(fr, true)).status).toBe("started");
    releaseOld();
    if (old.status === "started") await old.done;
    const s = await fr.status(P);
    expect(s).toMatchObject({ status: "done", startedAt: after(FIRST_RUN_STALE_MS + 1).toISOString() });
    expect(s.steps?.crawl).toEqual({ state: "skipped", code: "no_site" });
  });

  it("two retry kicks at once on a failed run start one run", async () => {
    const { d, calls, fail } = failingOnce();
    const fr = createFirstRun(d);
    await kickAndWait(fr);
    fail.on = false;
    const [a, b] = await Promise.all([fr.kick(P, { retry: true }), fr.kick(P, { retry: true })]);
    expect([a.status, b.status].sort()).toEqual(["already", "started"]);
    if (a.status === "started") await a.done;
    if (b.status === "started") await b.done;
    expect(calls).toMatchObject({ seed: 2, crawl: 2, gsc: 2 });
  });

  it("a retry kick without consent claims nothing", async () => {
    const { d, fail } = failingOnce();
    const fr = createFirstRun(d);
    await kickAndWait(fr);
    fail.on = false;
    d.allowed = async () => false;
    expect((await fr.kick(P, { retry: true })).status).toBe("not_allowed");
    expect((await fr.status(P)).status).toBe("failed");
  });
});
