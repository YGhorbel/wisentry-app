// A3 x C4 follow-up: after onboarding, a first run that stopped on no_class starts again once the founder confirms (or changes) the class.
// Fakes only: memory stores, no model, no network, no database.
import { describe, expect, it, vi } from "vitest";
import { createFirstRun, memoryFirstRunStore, type FirstRunDeps } from "../src/projects/first-run";
import { createFirstRunClassConfirm, withFirstRunKick, type FirstRunClassDeps } from "../src/projects/first-run-class";
import { classChangeHook } from "../src/projects/class-change";
import { memoryProjectStore } from "../src/projects/store";
import { memoryInboxStore } from "../src/inbox/store";
import { buildRegistry } from "../src/registry";
import { createRunClassResolver, RunClassError } from "../src/registry/classes/run-class";

const P = "proj-u1";
const T0 = new Date(Date.UTC(2026, 10, 19, 9, 0));
const registry = buildRegistry({ readFile: () => { throw new Error("no file"); } });

/** C5: class changes read the latest Brief version; these projects have none yet. */
const NO_BRIEF = { latestVersion: async () => 0 };

async function setup(o: { finalized?: boolean; allowed?: boolean; classes?: FirstRunDeps["classes"] } = {}) {
  const projects = memoryProjectStore();
  await projects.claim(P, "u1");
  const inbox = memoryInboxStore();
  const state = { finalized: o.finalized ?? true, allowed: o.allowed ?? true };
  const calls = { seed: 0, crawl: 0, gsc: 0 };
  const store = memoryFirstRunStore();
  // While onboarding is open the resolver refuses a null class (class_unconfirmed), as in production.
  const resolver = createRunClassResolver({ projects, entries: registry, onboardingActive: async () => !state.finalized });
  const firstRun = createFirstRun({
    store, allowed: async () => state.allowed, classes: o.classes ?? resolver, clock: () => T0,
    projects, onboardingFinalized: async () => state.finalized,
    seed: async () => { calls.seed++; return "done"; },
    crawl: async () => { calls.crawl++; return { status: "no_site" }; },
    gscProperty: async () => undefined,
    pullGsc: async () => { calls.gsc++; return { status: "busy" }; },
  });
  const onboardingActive = async () => !state.finalized;
  const d: FirstRunClassDeps = {
    projects, firstRun, allowed: async () => state.allowed, onboardingFinalized: async () => state.finalized, clock: () => T0,
    classChange: { projects, inbox, briefs: NO_BRIEF, onboardingActive, clock: () => T0 },
  };
  return { d, projects, inbox, store, firstRun, calls, state, confirm: createFirstRunClassConfirm(d) };
}

/** A first run whose kick found no class: onboarding was still open, so the class was not backfilled. */
async function stoppedOnNoClass() {
  const s = await setup({ finalized: false });
  expect(await s.firstRun.kick(P)).toEqual({ status: "no_class", code: "class_unconfirmed" });
  s.state.finalized = true;
  // Read from stored state (finalized, no class, no run row), so a restart in between changes nothing.
  expect(await s.firstRun.status(P)).toEqual({ status: "not_started", code: "no_class" });
  return s;
}

describe("confirm the class from the first-run panel", () => {
  it("sets the class through setClass (founder_confirmed) and starts the run under its pack", async () => {
    const s = await stoppedOnNoClass();
    const r = await s.confirm(P, "b2b");
    expect(r).toMatchObject({ ok: true, outcome: "started" });
    expect(await s.projects.businessClass(P)).toBe("b2b");
    expect((await s.projects.classEvents(P)).map((e) => [e.from, e.to, e.source])).toEqual([[null, "b2b", "founder_confirmed"]]);
    expect((await s.store.get(P))?.packRef).toBe("b2b@1");
    expect(r.ok && "view" in r ? r.view.code : "x").toBeUndefined(); // no_class is gone
  });

  it("is idempotent: a second confirm writes no class event and claims no second run", async () => {
    const s = await stoppedOnNoClass();
    await s.confirm(P, "b2c");
    const again = await s.confirm(P, "b2c");
    expect(again).toMatchObject({ ok: true, outcome: "already" });
    expect(await s.projects.classEvents(P)).toHaveLength(1);
    await vi.waitFor(async () => expect((await s.store.get(P))?.status).toBe("done"));
    expect(s.calls.seed).toBe(1);
  });

  it("two confirms at once: one runs, the other answers busy, and only one run is claimed", async () => {
    const s = await stoppedOnNoClass();
    const [a, b] = await Promise.all([s.confirm(P, "b2c"), s.confirm(P, "b2b")]);
    expect([a, b].filter((r) => !r.ok && r.error === "busy")).toHaveLength(1);
    expect(await s.projects.classEvents(P)).toHaveLength(1);
    await vi.waitFor(async () => expect((await s.store.get(P))?.status).toBe("done"));
    expect(s.calls.seed).toBe(1);
  });

  it("a stored class that differs goes through the class change approval; nothing runs until it is approved", async () => {
    const s = await stoppedOnNoClass();
    await s.projects.backfillClass(P, T0); // another run path backfilled b2c in between
    const r = await s.confirm(P, "b2b");
    expect(r).toEqual({ ok: true, outcome: "change_requested" });
    expect(await s.projects.businessClass(P)).toBe("b2c");
    const items = await s.inbox.list(P);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ gate: "brief_change", detail: { kind: "class_change", from: "b2c", to: "b2b" } });
    expect(await s.store.get(P)).toBeUndefined();
  });

  it("the class change rules hold: a second change on the same UTC day is the daily limit", async () => {
    const s = await stoppedOnNoClass();
    await s.projects.setClass(P, "b2c", T0);
    await s.projects.setClass(P, "b2b2c", T0); // founder_changed today
    expect(await s.confirm(P, "b2b")).toEqual({ ok: false, error: "daily_limit" });
  });

  it("the stored class confirmed as is: no write, and the run starts", async () => {
    const s = await stoppedOnNoClass();
    await s.projects.backfillClass(P, T0);
    expect(await s.confirm(P, "b2c")).toMatchObject({ ok: true, outcome: "started" });
    expect((await s.projects.classEvents(P)).map((e) => e.source)).toEqual(["backfill"]);
  });

  it("while onboarding is open it refuses: the Guide's confirm_class sets the class there", async () => {
    const s = await setup({ finalized: false });
    expect(await s.confirm(P, "b2b")).toEqual({ ok: false, error: "onboarding" });
    expect(await s.projects.businessClass(P)).toBeNull();
    expect(await s.store.get(P)).toBeUndefined();
  });

  it("without consent it refuses before any write", async () => {
    const s = await setup({ allowed: false });
    expect(await s.confirm(P, "b2b")).toEqual({ ok: false, error: "not_allowed" });
    expect(await s.projects.businessClass(P)).toBeNull();
    expect(await s.store.get(P)).toBeUndefined();
  });

  it("a class that still cannot be read answers no_class again and claims nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await setup({ classes: async () => { throw new RunClassError("no_project"); } });
    const r = await s.confirm(P, "b2b");
    // The pick was stored, so the view no longer reads no_class: it reads class_set, the run did not start and the panel offers a retry.
    expect(r).toEqual({ ok: true, outcome: "no_class", view: { status: "not_started", code: "class_set" } });
    expect(await s.projects.businessClass(P)).toBe("b2b");
    expect(await s.store.get(P)).toBeUndefined();
    warn.mockRestore();
  });
});

/** A class saved after onboarding whose run did not start (the kick failed after setClass): the status reads class_set. */
async function stoppedOnClassSet() {
  const s = await setup();
  await s.projects.setClass(P, "b2b", T0);
  expect(await s.firstRun.status(P)).toEqual({ status: "not_started", code: "class_set" });
  return s;
}

describe("retry a first run whose class is saved (class_set)", () => {
  it("a retry kicks the run under the stored class and writes no class", async () => {
    const s = await stoppedOnClassSet();
    const r = await s.confirm(P);
    expect(r).toMatchObject({ ok: true, outcome: "started" });
    expect((await s.store.get(P))?.packRef).toBe("b2b@1");
    expect(await s.projects.classEvents(P)).toHaveLength(1); // only the original confirm
    expect(await s.inbox.list(P)).toEqual([]); // never a class change request
    expect(r.ok && "view" in r ? r.view.code : "x").toBeUndefined(); // class_set is gone
  });

  it("a second retry claims no second run", async () => {
    const s = await stoppedOnClassSet();
    await s.confirm(P);
    expect(await s.confirm(P)).toMatchObject({ ok: true, outcome: "already" });
    await vi.waitFor(async () => expect((await s.store.get(P))?.status).toBe("done"));
    expect(s.calls.seed).toBe(1);
  });

  it("a retry with no stored class writes nothing, kicks nothing and returns the no_class view", async () => {
    const s = await stoppedOnNoClass();
    const kick = vi.spyOn(s.firstRun, "kick");
    expect(await s.confirm(P)).toEqual({ ok: true, outcome: "no_class", view: { status: "not_started", code: "no_class" } });
    expect(kick).not.toHaveBeenCalled();
    expect(await s.projects.businessClass(P)).toBeNull();
  });

  it("a retry keeps the same refusals: onboarding open, then no consent", async () => {
    const open = await setup({ finalized: false });
    await open.projects.setClass(P, "b2c", T0);
    expect(await open.confirm(P)).toEqual({ ok: false, error: "onboarding" });
    const s = await setup({ allowed: false });
    await s.projects.setClass(P, "b2c", T0);
    expect(await s.confirm(P)).toEqual({ ok: false, error: "not_allowed" });
    expect(await s.store.get(P)).toBeUndefined();
  });

  it("a retry whose kick still cannot read the class answers no_class with the class_set view", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await setup({ classes: async () => { throw new RunClassError("no_project"); } });
    await s.projects.setClass(P, "b2b", T0);
    expect(await s.confirm(P)).toEqual({ ok: true, outcome: "no_class", view: { status: "not_started", code: "class_set" } });
    warn.mockRestore();
  });
});

describe("retry a first run that failed or went stale", () => {
  /** A saved class and a first run whose seed step failed: the row reads failed. */
  async function failedRun() {
    const s = await setup();
    await s.projects.setClass(P, "b2b", T0);
    const fail = { on: true };
    s.firstRun = createFirstRun({
      store: s.store, allowed: async () => s.state.allowed, classes: createRunClassResolver({ projects: s.projects, entries: registry, onboardingActive: async () => false }), clock: () => T0,
      projects: s.projects, onboardingFinalized: async () => true,
      seed: async () => { s.calls.seed++; if (fail.on) throw new Error("db down"); return "done"; },
      crawl: async () => ({ status: "no_site" }), gscProperty: async () => undefined, pullGsc: async () => ({ status: "busy" }),
    });
    const confirm = createFirstRunClassConfirm({ ...s.d, firstRun: s.firstRun });
    const k = await s.firstRun.kick(P);
    if (k.status === "started") await k.done;
    expect((await s.firstRun.status(P)).status).toBe("failed");
    fail.on = false;
    return { ...s, confirm };
  }

  it("a retry starts the run again under the stored class, writes no class and files no inbox item", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await failedRun();
    const r = await s.confirm(P);
    expect(r).toMatchObject({ ok: true, outcome: "started", view: { status: "running", packRef: "b2b@1" } });
    await vi.waitFor(async () => expect((await s.store.get(P))?.status).toBe("done"));
    expect(s.calls.seed).toBe(2);
    expect(await s.projects.businessClass(P)).toBe("b2b");
    expect(await s.projects.classEvents(P)).toHaveLength(1); // only the original setClass
    expect(await s.inbox.list(P)).toEqual([]);
    warn.mockRestore();
  });

  it("a pick of the stored class on a failed run is not a retry: it answers already and starts nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await failedRun();
    expect(await s.confirm(P, "b2b")).toMatchObject({ ok: true, outcome: "already", view: { status: "failed" } });
    expect(s.calls.seed).toBe(1);
    warn.mockRestore();
  });

  it("without consent a retry of a failed run refuses and claims nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await failedRun();
    s.state.allowed = false;
    expect(await s.confirm(P)).toEqual({ ok: false, error: "not_allowed" });
    expect((await s.store.get(P))?.status).toBe("failed");
    expect(s.calls.seed).toBe(1);
    warn.mockRestore();
  });
});

describe("an approved class change starts a first run that stopped on no_class", () => {
  it("applies the class, then kicks the first run under the new pack", async () => {
    const s = await stoppedOnNoClass();
    await s.projects.backfillClass(P, T0);
    const hook = withFirstRunKick(classChangeHook({ projects: s.projects, briefs: NO_BRIEF }), { kick: s.firstRun.kick, onboardingFinalized: s.d.onboardingFinalized });
    await hook.apply(P, "b2b", T0);
    expect(await s.projects.businessClass(P)).toBe("b2b");
    expect((await s.store.get(P))?.packRef).toBe("b2b@1");
  });

  it("kicks nothing for a project whose onboarding is not finalized", async () => {
    const s = await setup();
    await s.projects.backfillClass(P, T0);
    s.state.finalized = false;
    const hook = withFirstRunKick(classChangeHook({ projects: s.projects, briefs: NO_BRIEF }), { kick: s.firstRun.kick, onboardingFinalized: s.d.onboardingFinalized });
    await hook.apply(P, "b2b", T0);
    expect(await s.store.get(P)).toBeUndefined();
  });

  it("a kick that throws never fails the decision, and the log holds no message text", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await setup();
    await s.projects.backfillClass(P, T0);
    const hook = withFirstRunKick(classChangeHook({ projects: s.projects, briefs: NO_BRIEF }), { kick: async () => { throw new Error("jo@acme.io idea"); }, onboardingFinalized: async () => true });
    await expect(hook.apply(P, "b2b", T0)).resolves.toBeUndefined();
    expect(warn.mock.calls.flat().join(" ")).not.toMatch(/acme|idea/);
    warn.mockRestore();
  });

  it("a failed apply throws and kicks nothing", async () => {
    const kick = vi.fn();
    const hook = withFirstRunKick({ allowed: async () => true, apply: async () => { throw new Error("class change: no project"); } }, { kick, onboardingFinalized: async () => true });
    await expect(hook.apply(P, "b2b", T0)).rejects.toThrow();
    expect(kick).not.toHaveBeenCalled();
  });
});
