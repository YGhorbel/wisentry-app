// A3: the first run after onboarding. Fakes only: no network, no model, no database.
import { describe, expect, it, vi } from "vitest";
import { createFirstRun, memoryFirstRunStore, type FirstRunDeps } from "../src/projects/first-run";

const P = "proj-u1";
const T0 = new Date(Date.UTC(2026, 10, 19, 9, 0));

function deps(over: Partial<FirstRunDeps> = {}) {
  const calls = { seed: 0, crawl: 0, gsc: 0, allowed: 0 };
  const d: FirstRunDeps = {
    store: memoryFirstRunStore(),
    allowed: async () => { calls.allowed++; return true; },
    // A3 x C4: a b2c project with the v1 pack (all three steps); tests/first-run-class.test.ts covers the per-class packs.
    classes: async () => ({ cls: "b2c", packRef: "b2c@1", allowed: new Set(["gsc"]) }),
    projects: { businessClass: async () => "b2c" },
    onboardingFinalized: async () => true,
    seed: async () => { calls.seed++; return "done"; },
    crawl: async () => { calls.crawl++; return { status: "ok", runId: "c1", pages: 3, capped: false, blockedByRobots: 0, counts: {} } as never; },
    gscProperty: async () => "sc-domain:habito.app",
    pullGsc: async () => { calls.gsc++; return { status: "ok", id: "g1", queries: 1, pages: 1, sitemaps: 0, inspections: 0, inspectionErrors: 0 }; },
    clock: () => T0,
    ...over,
  };
  return { d, calls };
}

async function kickAndWait(fr: ReturnType<typeof createFirstRun>, p = P) {
  const r = await fr.kick(p);
  if (r.status === "started") await r.done;
  return r;
}

describe("first run", () => {
  it("finalize starts seed, crawl and Search Console once, and the status reads done", async () => {
    const { d, calls } = deps();
    const fr = createFirstRun(d);
    expect((await fr.status(P)).status).toBe("not_started");
    const r = await kickAndWait(fr);
    expect(r.status).toBe("started");
    expect(calls).toMatchObject({ seed: 1, crawl: 1, gsc: 1 });
    const s = await fr.status(P);
    expect(s.status).toBe("done");
    expect(s.steps).toEqual({ seed: { state: "done" }, crawl: { state: "done" }, gsc: { state: "done" } });
  });

  it("a second kick (a reload or a double confirm) starts nothing", async () => {
    const { d, calls } = deps();
    const fr = createFirstRun(d);
    await kickAndWait(fr);
    expect((await fr.kick(P)).status).toBe("already");
    expect(calls).toMatchObject({ seed: 1, crawl: 1, gsc: 1 });
  });

  it("two kicks at the same time start one run", async () => {
    const { d, calls } = deps();
    const fr = createFirstRun(d);
    const [a, b] = await Promise.all([fr.kick(P), fr.kick(P)]);
    expect([a.status, b.status].sort()).toEqual(["already", "started"]);
    if (a.status === "started") await a.done;
    if (b.status === "started") await b.done;
    expect(calls).toMatchObject({ seed: 1, crawl: 1, gsc: 1 });
  });

  it("the status reads running while the steps are working", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { d } = deps({ crawl: async () => { await gate; return { status: "no_site" }; } });
    const fr = createFirstRun(d);
    const r = await fr.kick(P);
    expect((await fr.status(P)).status).toBe("running");
    release();
    if (r.status === "started") await r.done;
    expect((await fr.status(P)).status).toBe("done");
  });

  it("one failed step does not stop the others, and the run reads failed", async () => {
    const { d, calls } = deps({ seed: async () => { calls.seed++; throw new Error("db down"); } });
    const fr = createFirstRun(d);
    await kickAndWait(fr);
    expect(calls).toMatchObject({ seed: 1, crawl: 1, gsc: 1 });
    const s = await fr.status(P);
    expect(s.status).toBe("failed");
    expect(s.steps).toMatchObject({ seed: { state: "failed" }, crawl: { state: "done" }, gsc: { state: "done" } });
  });

  it("a crawl error is a failed step; nothing to crawl and no Search Console property are skipped, not failed", async () => {
    const a = deps({ crawl: async () => ({ status: "error", message: "boom" }) });
    const fa = createFirstRun(a.d);
    await kickAndWait(fa);
    expect((await fa.status(P)).steps?.crawl).toEqual({ state: "failed", code: "crawl_error" });

    const b = deps({ crawl: async () => ({ status: "no_site" }), gscProperty: async () => undefined, seed: async () => "no_brief" });
    const fb = createFirstRun(b.d);
    await kickAndWait(fb);
    const s = await fb.status(P);
    expect(s.status).toBe("done");
    expect(s.steps).toEqual({ seed: { state: "skipped", code: "no_brief" }, crawl: { state: "skipped", code: "no_site" }, gsc: { state: "skipped", code: "not_connected" } });
    expect(b.calls.gsc).toBe(0); // no property: Google is not called
  });

  it("Search Console results map to fixed codes", async () => {
    for (const [res, step] of [
      [{ status: "not_configured", reason: "no key file" }, { state: "skipped", code: "not_configured" }],
      [{ status: "skipped", reason: "same day" }, { state: "skipped", code: "already_pulled" }],
      [{ status: "busy" }, { state: "skipped", code: "busy" }],
      [{ status: "property_not_accessible" }, { state: "failed", code: "property_not_accessible" }],
      [{ status: "error", message: "x" }, { state: "failed", code: "gsc_error" }],
    ] as const) {
      const { d } = deps({ pullGsc: async () => res as never });
      const fr = createFirstRun(d);
      await kickAndWait(fr);
      expect((await fr.status(P)).steps?.gsc).toEqual(step);
    }
  });

  it("a project without consent starts nothing and claims nothing", async () => {
    const { d, calls } = deps({ allowed: async () => false });
    const fr = createFirstRun(d);
    expect((await fr.kick(P)).status).toBe("not_allowed");
    expect(calls).toMatchObject({ seed: 0, crawl: 0, gsc: 0 });
    expect((await fr.status(P)).status).toBe("not_started");
  });

  it("a run left running for over 30 minutes reads failed", async () => {
    let now = T0;
    const { d } = deps({ clock: () => now, crawl: () => new Promise(() => {}) });
    const fr = createFirstRun(d);
    await fr.kick(P);
    now = new Date(T0.getTime() + 31 * 60_000);
    const s = await fr.status(P);
    expect(s.status).toBe("failed");
    expect(s.code).toBe("stale");
  });

  it("logs hold no project text and the result holds no error message", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { d } = deps({ seed: async () => { throw new Error("idea: a secret plan for jo@acme.io"); } });
    const fr = createFirstRun(d);
    await kickAndWait(fr);
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).not.toMatch(/secret|acme|idea/);
    expect(JSON.stringify(await fr.status(P))).not.toMatch(/secret|acme|idea/);
    warn.mockRestore();
  });

  it("a store failure on finish never throws out of the background run", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = memoryFirstRunStore();
    const { d } = deps({ store: { ...store, finish: async () => { throw new Error("db"); } } });
    const fr = createFirstRun(d);
    const r = await fr.kick(P);
    expect(r.status).toBe("started");
    if (r.status === "started") await expect(r.done).resolves.toBeUndefined();
    warn.mockRestore();
  });
});

// A3: a finalized project whose owner has not accepted the current terms cannot start, so the status says so instead of class_set or no_class.
describe("first run status: consent", () => {
  it("a finalized project with a saved class, no run row and no consent reads consent_required, not class_set", async () => {
    const { d } = deps({ allowed: async () => false });
    expect(await createFirstRun(d).status(P)).toEqual({ status: "not_started", code: "consent_required" });
  });

  it("consent_required also comes before no_class", async () => {
    const { d } = deps({ allowed: async () => false, projects: { businessClass: async () => null } });
    expect(await createFirstRun(d).status(P)).toEqual({ status: "not_started", code: "consent_required" });
  });

  it("with consent the codes stay as before: class_set with a class, no_class without", async () => {
    expect(await createFirstRun(deps().d).status(P)).toEqual({ status: "not_started", code: "class_set" });
    expect(await createFirstRun(deps({ projects: { businessClass: async () => null } }).d).status(P)).toEqual({ status: "not_started", code: "no_class" });
  });

  it("before onboarding is finalized the status has no code and consent is not read", async () => {
    let reads = 0;
    const { d } = deps({ allowed: async () => { reads++; return false; }, onboardingFinalized: async () => false });
    expect(await createFirstRun(d).status(P)).toEqual({ status: "not_started" });
    expect(reads).toBe(0);
  });

  it("a project that has a run row shows the row; consent is not read", async () => {
    const { d, calls } = deps();
    const fr = createFirstRun(d);
    await kickAndWait(fr);
    const before = calls.allowed;
    expect((await fr.status(P)).status).toBe("done");
    expect(calls.allowed).toBe(before);
  });

  it("a consent read that fails rejects the status read, so the route answers 503", async () => {
    const { d } = deps({ allowed: async () => { throw new Error("db down"); } });
    await expect(createFirstRun(d).status(P)).rejects.toThrow();
  });
});
