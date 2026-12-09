import { describe, expect, it } from "vitest";
import { memoryLeases } from "../src/lease";
import { buildRegistry } from "../src/registry";
import { createRunClassResolver } from "../src/registry/classes/run-class";
import type { BusinessClass } from "../src/registry/classes/schema";
import { planRun, runVisibility, type VisRunDeps } from "../src/visibility/run";
import { promptHash } from "../src/visibility/seed";
import { memoryVisStore } from "../src/visibility/store-memory";
import { stubTarget } from "../src/visibility/target-stub";
import type { AnswerTarget, RunType } from "../src/visibility/targets";
import { newEntityId, newPromptId, type Entity } from "../src/visibility/types";
import { NARROW_PACKS, classReader } from "./helpers/class-packs";

/** C3 of ADR #179: a visibility run asks only the engines its project's class pack allows. The targets are stubs with registry ids; no network. */
const registry = buildRegistry({ readFile: () => { throw new Error("no file"); } });
const NOW = new Date("2026-11-11T07:00:00Z");
const rid = () => Math.random().toString(36).slice(2, 10);
const TARGET_OF: Record<string, string> = { chatgpt: "openai", claude: "anthropic" };
const asTarget = (engineId: string): AnswerTarget => ({ ...stubTarget(engineId), id: TARGET_OF[engineId] ?? "stub" });

async function setup(cls: BusinessClass | null, runType: RunType, engines = ["chatgpt", "claude"]) {
  const store = memoryVisStore();
  const p = `test-vis-class-${rid()}`;
  await store.saveSettings({ ...(await store.getSettings(p)), engines, maxUsdRun: 0.5, maxUsdMonth: 10, paused: false });
  const ent = (kind: Entity["kind"], name: string, key: string): Entity => ({ id: newEntityId(), projectId: p, kind, name, domains: [], aliases: [], entityKey: key, source: "brief", enabled: true });
  await store.saveEntity(ent("brand", "Lumen", "lumen"));
  await store.saveEntity(ent("competitor", "Rival", "rival"));
  const text = "which serum is best";
  await store.savePrompt({ id: newPromptId(), projectId: p, text, textHash: promptHash(text), tags: [], systemTags: ["non_branded"], source: "brief", enabled: true });
  const deps: VisRunDeps = {
    store, leases: memoryLeases(), clock: () => NOW, runType,
    resolveTargets: (ids, rt) => ({ targets: ids.map((e) => (rt === "dev" ? stubTarget(e) : asTarget(e))), skipped: {} }),
    classes: createRunClassResolver({ projects: classReader({ [p]: cls }), entries: registry, packs: NARROW_PACKS }),
  };
  return { store, p, deps };
}

describe("visibility class filter", () => {
  it("a b2b project never asks an engine its pack excludes", async () => {
    const { p, deps, store } = await setup("b2b", "internal_test");
    const plan = await planRun(deps, p);
    expect(plan.jobs.map((j) => j.target.id)).toEqual(["anthropic"]);
    expect(plan.skipped.not_in_pack).toBe(1);
    const out = await runVisibility(deps, { projectId: p, trigger: "manual" });
    expect(out.status).toBe("done");
    expect(out.counts.not_in_pack).toBe(1);
    const answers = await store.readAnswers(p, { fromDay: "2026-11-01", limit: 50 });
    expect(answers.map((a) => a.engineId)).toEqual(["claude"]);
  });

  it("a null class asks what a b2c project asks", async () => {
    const n = await setup(null, "internal_test"), c = await setup("b2c", "internal_test");
    const pn = await planRun(n.deps, n.p), pc = await planRun(c.deps, c.p);
    expect(pn.jobs.map((j) => j.target.id)).toEqual(["openai", "anthropic"]);
    expect(pn.jobs.map((j) => j.target.id)).toEqual(pc.jobs.map((j) => j.target.id));
    expect(pn.skipped.not_in_pack).toBeUndefined();
  });

  it("dev runs keep the stub, which every v1 pack allows", async () => {
    const { p, deps } = await setup("b2b", "dev");
    const plan = await planRun(deps, p);
    expect(plan.jobs.map((j) => j.target.id)).toEqual(["stub", "stub"]);
  });

  it("every engine outside the pack refuses the run as no_engines and asks nothing", async () => {
    const { p, deps, store } = await setup("b2b", "internal_test", ["chatgpt"]);
    const plan = await planRun(deps, p);
    expect(plan).toMatchObject({ refusal: "no_engines", skipped: { not_in_pack: 1 } });
    expect((await runVisibility(deps, { projectId: p, trigger: "manual" })).status).toBe("capped");
    expect(await store.readAnswers(p, { fromDay: "2026-11-01", limit: 50 })).toHaveLength(0);
  });

  it("C5: each run reads the class as it is at start, with no stored pack ref, so a class change applies from the next run", async () => {
    const { p, deps } = await setup("b2c", "internal_test");
    const map: Record<string, BusinessClass | null> = { [p]: "b2c" };
    const inner = createRunClassResolver({ projects: classReader(map), entries: registry, packs: NARROW_PACKS });
    const calls: unknown[][] = [];
    const d: VisRunDeps = { ...deps, classes: (...a) => { calls.push(a); return inner(...a); } };
    expect((await planRun(d, p)).jobs.map((j) => j.target.id)).toEqual(["openai", "anthropic"]);
    map[p] = "b2b";
    expect((await planRun(d, p)).jobs.map((j) => j.target.id)).toEqual(["anthropic"]);
    expect(calls).toEqual([[p, "internal_test"], [p, "internal_test"]]);
  });

  it("a class read that fails rejects the plan (fail closed)", async () => {
    const { p, deps } = await setup("b2b", "internal_test");
    await expect(planRun({ ...deps, classes: async () => { throw new Error("db down"); } }, p)).rejects.toThrow("db down");
  });
});
