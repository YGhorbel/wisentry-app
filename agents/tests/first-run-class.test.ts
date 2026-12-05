// A3 x C4 wiring: the first run after onboarding uses the class pack the founder confirmed, never a default one.
// Per-class fixture packs, fakes only: no model, no network, no database.
import { describe, expect, it, vi } from "vitest";
import { createFirstRun, memoryFirstRunStore, FIRST_RUN_WORKFLOWS, FirstRunViewSchema, type FirstRunDeps } from "../src/projects/first-run";
import { memoryProjectStore } from "../src/projects/store";
import { buildRegistry } from "../src/registry";
import { BUSINESS_CLASSES, CLASS_PACKS, packRef } from "../src/registry/classes";
import { createRunClassResolver, RunClassError } from "../src/registry/classes/run-class";
import type { BusinessClass, ClassPack } from "../src/registry/classes/schema";
import { runTurn } from "../src/onboarding/turn";
import { classReader } from "./helpers/class-packs";
import { CTX, classlessProject, makeDeps } from "./helpers/onboarding-fakes";

const P = "proj-u1";
const T0 = new Date(Date.UTC(2026, 10, 19, 9, 0));
const registry = buildRegistry({ readFile: () => { throw new Error("no file"); } });

/**
 * One fixture pack per class, each leaving out a different first-run step: b2c is today's pack (all three steps), b2b drops the
 * `gsc` registry entry, b2b2c drops the crawl workflow. The v1 packs keep every step, so only fixtures can show the narrowing.
 */
const without = (p: ClassPack, workflow: string): ClassPack => ({ ...p, plan: { ...p.plan, workflows: p.plan.workflows.filter((w) => w !== workflow) } });
const FIXTURE_PACKS: Record<BusinessClass, ClassPack> = {
  b2c: CLASS_PACKS.b2c,
  b2b: { ...CLASS_PACKS.b2b, entries: { allow: CLASS_PACKS.b2b.entries.allow.filter((id) => id !== "gsc") } },
  b2b2c: without(CLASS_PACKS.b2b2c, FIRST_RUN_WORKFLOWS.crawl),
};

function deps(classes: Record<string, BusinessClass | null>, over: Partial<FirstRunDeps> = {}, packs = FIXTURE_PACKS) {
  const calls = { seed: 0, crawl: 0, gscProperty: 0, gsc: 0 };
  const d: FirstRunDeps = {
    store: memoryFirstRunStore(),
    allowed: async () => true,
    classes: createRunClassResolver({ projects: classReader(classes), entries: registry, packs }),
    projects: classReader(classes),
    onboardingFinalized: async () => true,
    packs,
    seed: async () => { calls.seed++; return "done"; },
    crawl: async () => { calls.crawl++; return { status: "ok", runId: "c1", pages: 3, capped: false, blockedByRobots: 0, counts: {} } as never; },
    gscProperty: async () => { calls.gscProperty++; return "sc-domain:habito.app"; },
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

describe("first run uses the confirmed class pack", () => {
  it("records the pack ref of the class the founder confirmed, for every class", async () => {
    for (const cls of BUSINESS_CLASSES) {
      const { d } = deps({ [P]: cls }, {}, CLASS_PACKS);
      const fr = createFirstRun(d);
      expect((await kickAndWait(fr)).status).toBe("started");
      expect((await d.store.get(P))?.packRef).toBe(packRef(cls));
    }
  });

  it("the v1 packs keep all three steps for every class", async () => {
    for (const cls of BUSINESS_CLASSES) {
      const { d, calls } = deps({ [P]: cls }, {}, CLASS_PACKS);
      const fr = createFirstRun(d);
      await kickAndWait(fr);
      expect(calls).toMatchObject({ seed: 1, crawl: 1, gsc: 1 });
      expect((await fr.status(P)).steps).toEqual({ seed: { state: "done" }, crawl: { state: "done" }, gsc: { state: "done" } });
    }
  });

  it("b2c fixture: all three steps run", async () => {
    const { d, calls } = deps({ [P]: "b2c" });
    const fr = createFirstRun(d);
    await kickAndWait(fr);
    expect(calls).toMatchObject({ seed: 1, crawl: 1, gsc: 1 });
    expect((await fr.status(P)).status).toBe("done");
  });

  it("b2b fixture without the gsc entry: Search Console is skipped as not_in_pack and Google is never asked", async () => {
    const { d, calls } = deps({ [P]: "b2b" });
    const fr = createFirstRun(d);
    await kickAndWait(fr);
    const s = await fr.status(P);
    expect(s.status).toBe("done");
    expect(s.steps).toEqual({ seed: { state: "done" }, crawl: { state: "done" }, gsc: { state: "skipped", code: "not_in_pack" } });
    expect(calls).toMatchObject({ seed: 1, crawl: 1, gscProperty: 0, gsc: 0 });
  });

  it("b2b2c fixture without the crawl workflow: the crawl is skipped as not_in_pack and never called", async () => {
    const { d, calls } = deps({ [P]: "b2b2c" });
    const fr = createFirstRun(d);
    await kickAndWait(fr);
    expect((await fr.status(P)).steps).toEqual({ seed: { state: "done" }, crawl: { state: "skipped", code: "not_in_pack" }, gsc: { state: "done" } });
    expect(calls).toMatchObject({ seed: 1, crawl: 0, gsc: 1 });
  });

  it("a pack without the visibility workflow skips the seed", async () => {
    const packs = { ...CLASS_PACKS, b2c: without(CLASS_PACKS.b2c, FIRST_RUN_WORKFLOWS.seed) };
    const { d, calls } = deps({ [P]: "b2c" }, {}, packs);
    const fr = createFirstRun(d);
    await kickAndWait(fr);
    expect((await fr.status(P)).steps?.seed).toEqual({ state: "skipped", code: "not_in_pack" });
    expect(calls.seed).toBe(0);
  });

  it("the status view carries the pack ref the run started under, and nothing else new", async () => {
    const { d } = deps({ [P]: "b2b" }, {}, CLASS_PACKS);
    const fr = createFirstRun(d);
    await kickAndWait(fr);
    const view = await fr.status(P);
    expect(Object.keys(view).sort()).toEqual(["finishedAt", "packRef", "startedAt", "status", "steps"]);
    expect(view.packRef).toBe("b2b@1");
    expect(FirstRunViewSchema.safeParse(view).success).toBe(true);
  });

  it("a row from before 0045 (no pack ref) reads without one", async () => {
    const store = memoryFirstRunStore();
    await store.claim(P, T0);
    const { d } = deps({ [P]: "b2c" }, { store });
    expect(await createFirstRun(d).status(P)).not.toHaveProperty("packRef");
  });

  it("a stored pack ref outside the format never reaches the view", async () => {
    const store = memoryFirstRunStore();
    const bad = { ...store, get: async () => ({ projectId: P, status: "done" as const, steps: {}, startedAt: T0, packRef: "b2b@1 <script>" }) };
    const { d } = deps({ [P]: "b2c" }, { store: bad });
    expect(await createFirstRun(d).status(P)).not.toHaveProperty("packRef");
  });
});

describe("no class, no first run (fail closed, never a default pack)", () => {
  it("a classless project still in onboarding claims nothing and runs nothing; once the class is set the run starts", async () => {
    const store = memoryProjectStore();
    await store.claim(P, "u1");
    let active = true;
    const resolver = createRunClassResolver({ projects: store, entries: registry, onboardingActive: async () => active });
    const { d, calls } = deps({}, { classes: resolver, projects: store, onboardingFinalized: async () => !active });
    const fr = createFirstRun(d);
    expect(await fr.kick(P)).toEqual({ status: "no_class", code: "class_unconfirmed" });
    expect(calls).toMatchObject({ seed: 0, crawl: 0, gsc: 0 });
    expect(await fr.status(P)).toEqual({ status: "not_started" }); // onboarding still open: the Guide asks for the class, not the panel
    expect(await store.businessClass(P)).toBeNull(); // nothing was backfilled behind the founder's back
    active = false;
    expect(await fr.status(P)).toEqual({ status: "not_started", code: "no_class" });

    await store.setClass(P, "b2b", T0);
    expect((await kickAndWait(fr)).status).toBe("started");
    expect((await d.store.get(P))?.packRef).toBe("b2b@1");
    expect(await fr.status(P)).not.toHaveProperty("code"); // the run started: no_class is gone
  });

  it("no_class is read from stored state, so it survives a restart: a fresh instance that kicked nothing still reads it", async () => {
    const store = memoryFirstRunStore();
    const classes = vi.fn(async () => { throw new RunClassError("no_project"); });
    const before = createFirstRun(deps({ [P]: null }, { store, classes }).d);
    expect((await before.kick(P)).status).toBe("no_class");
    const after = createFirstRun(deps({ [P]: null }, { store, classes }).d); // the process restarted: nothing kept in memory
    expect(await after.status(P)).toEqual({ status: "not_started", code: "no_class" });
    expect(classes).toHaveBeenCalledTimes(1); // the status read never resolves the class (no backfill write)
    expect(await store.get(P)).toBeUndefined();
  });

  it("no_class needs all three: onboarding finalized, no stored class and no claimed run", async () => {
    const finalized: Record<string, boolean> = { "p-open": false, "p-class": true, "p-none": true };
    const { d } = deps({ "p-open": null, "p-class": "b2b", "p-none": null }, { onboardingFinalized: async (p) => finalized[p] ?? false });
    const fr = createFirstRun(d);
    expect(await fr.status("p-open")).toEqual({ status: "not_started" });
    expect(await fr.status("p-class")).toEqual({ status: "not_started", code: "class_set" }); // a class but no run: see class_set below
    expect(await fr.status("proj-other")).toEqual({ status: "not_started" });
    expect(await fr.status("p-none")).toEqual({ status: "not_started", code: "no_class" });
    await d.store.claim("p-none", T0);
    expect((await fr.status("p-none")).code).toBeUndefined(); // a claimed run reads as its row, never as no_class
  });

  it("a status read of a project with a run row reads neither onboarding nor the class", async () => {
    const onboardingFinalized = vi.fn(async () => true);
    const businessClass = vi.fn(async () => null);
    const { d } = deps({}, { onboardingFinalized, projects: { businessClass } });
    await d.store.claim(P, T0, "b2c@1");
    expect((await createFirstRun(d).status(P)).status).toBe("running");
    expect(onboardingFinalized).not.toHaveBeenCalled();
    expect(businessClass).not.toHaveBeenCalled();
  });

  it("a class read that throws claims nothing, and the log holds the code only", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { d, calls } = deps({}, { classes: async () => { throw new Error("db down for jo@acme.io idea"); } });
    const fr = createFirstRun(d);
    expect(await fr.kick(P)).toEqual({ status: "no_class", code: "error" });
    expect(calls).toMatchObject({ seed: 0, crawl: 0, gsc: 0 });
    expect(await d.store.get(P)).toBeUndefined();
    expect(warn.mock.calls.flat().join(" ")).not.toMatch(/acme|idea/);
    warn.mockRestore();
  });

  it("consent is still checked first: no consent never reads the class", async () => {
    const classes = vi.fn(async () => { throw new Error("must not be read"); });
    const { d } = deps({}, { allowed: async () => false, classes });
    expect((await createFirstRun(d).kick(P)).status).toBe("not_allowed");
    expect(classes).not.toHaveBeenCalled();
  });
});

describe("class set, run not started (class_set)", () => {
  it("a finalized project with a stored class and no run row reads class_set: the class was saved but the kick claimed nothing", async () => {
    const store = memoryFirstRunStore();
    // The kick could not start: the project row was missing or the database failed after the class was saved.
    const { d } = deps({ [P]: "b2b" }, { store, classes: async () => { throw new RunClassError("no_project"); } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await createFirstRun(d).kick(P)).status).toBe("no_class");
    warn.mockRestore();
    const after = createFirstRun(deps({ [P]: "b2b" }, { store }).d); // a reload, or a restart: read from stored state only
    expect(await after.status(P)).toEqual({ status: "not_started", code: "class_set" });
    expect(FirstRunViewSchema.safeParse({ status: "not_started", code: "class_set" }).success).toBe(true);
  });

  it("class_set is read only: the status never resolves the class and never writes one", async () => {
    const classes = vi.fn(async () => { throw new Error("must not be read"); });
    const setClass = vi.fn();
    const { d } = deps({ [P]: "b2c" }, { classes, projects: { businessClass: async () => "b2c", setClass } as never });
    expect((await createFirstRun(d).status(P)).code).toBe("class_set");
    expect(classes).not.toHaveBeenCalled();
    expect(setClass).not.toHaveBeenCalled();
    expect(await d.store.get(P)).toBeUndefined();
  });

  it("while onboarding is open a stored class reads plain not_started, and a claimed run reads as its row", async () => {
    let finalized = false;
    const { d } = deps({ [P]: "b2c" }, { onboardingFinalized: async () => finalized });
    const fr = createFirstRun(d);
    expect(await fr.status(P)).toEqual({ status: "not_started" });
    finalized = true;
    expect((await fr.status(P)).code).toBe("class_set");
    expect((await kickAndWait(fr)).status).toBe("started");
    expect(await fr.status(P)).not.toHaveProperty("code");
  });
});

describe("onboarding hand-off: confirm_class then the first run", () => {
  for (const cls of BUSINESS_CLASSES) {
    it(`a gated finish starts nothing; confirming ${cls} finalizes and the first run runs under ${cls}'s pack`, async () => {
      const projects = await classlessProject();
      const { d, calls } = deps({});
      const fr = createFirstRun({ ...d, projects, classes: createRunClassResolver({ projects, entries: registry, packs: FIXTURE_PACKS }) });
      const kicks: Promise<unknown>[] = [];
      const { deps: turnDeps } = makeDeps({ projects });
      turnDeps.onFinalized = async (p) => { const r = await fr.kick(p); if (r.status === "started") kicks.push(r.done); };

      await runTurn(turnDeps, CTX, { continue: true });
      const gated = await runTurn(turnDeps, CTX, { continue: true });
      expect(gated.plan.action).toBe("confirmClass");
      expect((await fr.status(CTX.projectId)).status).toBe("not_started");

      const fin = await runTurn(turnDeps, CTX, { action: "confirm_class", class: cls });
      expect(fin.finalized).toBe(true);
      await Promise.all(kicks);
      expect((await d.store.get(CTX.projectId))?.packRef).toBe(packRef(cls, FIXTURE_PACKS));
      const steps = (await fr.status(CTX.projectId)).steps;
      expect(steps?.gsc?.code === "not_in_pack").toBe(cls === "b2b");
      expect(steps?.crawl?.code === "not_in_pack").toBe(cls === "b2b2c");
      expect(calls.gsc).toBe(cls === "b2b" ? 0 : 1);
      expect(calls.crawl).toBe(cls === "b2b2c" ? 0 : 1);
    });
  }
});
