import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { memoryProjectStore } from "../src/projects/store";
import { buildRegistry } from "../src/registry";
import { B2B_PACK } from "../src/registry/classes/b2b";
import { PACK_REF_RE } from "../src/registry/classes";
import { classForRun, createRunClassResolver, keepAllowed, ONBOARDING_RUN_KINDS, packRefFor, RunClassError } from "../src/registry/classes/run-class";
import { NARROW_OUT, NARROW_PACKS, classReader as reader } from "./helpers/class-packs";

/** C3 of ADR #179: run paths take their entries from the project's class. No model, no network; the registry is built without files. */
const registry = buildRegistry({ readFile: () => { throw new Error("no file"); } });
const fixture = (cls: string) => JSON.parse(readFileSync(new URL(`./fixtures/classes/${cls}/entries.json`, import.meta.url), "utf8")) as Record<string, string[]>;

describe("classForRun (C4)", () => {
  it("a stored class is kept and nothing is backfilled", async () => {
    const projects = { ...reader({ pb: "b2b" }), backfillClass: vi.fn(async () => "b2c" as const) };
    expect(await classForRun({ projects }, "pb")).toBe("b2b");
    expect(projects.backfillClass).not.toHaveBeenCalled();
  });
  it("a null class outside onboarding is backfilled to b2c (Q13), once, so no run sees null", async () => {
    const classes: Record<string, "b2c" | null> = { pn: null };
    const projects = reader(classes);
    expect(await classForRun({ projects, onboardingActive: async () => false }, "pn")).toBe("b2c");
    expect(classes.pn).toBe("b2c");
  });
  it("a store backfill writes the event once and keeps a class the founder set", async () => {
    const store = memoryProjectStore();
    await store.claim("pn", "u1");
    const at = new Date("2026-11-19T09:00:00Z");
    expect(await classForRun({ projects: store, clock: () => at }, "pn")).toBe("b2c");
    expect(await classForRun({ projects: store, clock: () => at }, "pn")).toBe("b2c");
    expect((await store.classEvents("pn")).map((e) => e.source)).toEqual(["backfill"]);
  });
  it("refuses while onboarding is active and the founder has not confirmed a class", async () => {
    const projects = reader({ pn: null });
    await expect(classForRun({ projects, onboardingActive: async () => true }, "pn")).rejects.toMatchObject({ code: "class_unconfirmed" });
    expect(await projects.businessClass("pn")).toBeNull(); // nothing was backfilled
  });
  it("refuses an unknown project", async () => {
    await expect(classForRun({ projects: reader({}) }, "nobody")).rejects.toBeInstanceOf(RunClassError);
    await expect(classForRun({ projects: reader({}) }, "nobody")).rejects.toMatchObject({ code: "no_project" });
  });
});

describe("createRunClassResolver", () => {
  const resolve = createRunClassResolver({ projects: reader({ pb: "b2b", pc: "b2c", pbc: "b2b2c", pn: null }), entries: registry });

  it("matches the golden fixture of each class and run type", async () => {
    for (const [p, cls] of [["pc", "b2c"], ["pb", "b2b"], ["pbc", "b2b2c"]] as const) {
      for (const rt of ["dev", "internal_test", "customer"] as const) {
        const r = await resolve(p, rt);
        expect(r.cls).toBe(cls);
        expect([...r.allowed], `${cls} ${rt}`).toEqual(fixture(cls)[rt]);
      }
    }
  });

  it("a b2b project never gets a widget the b2b pack hides", async () => {
    const r = await resolve("pb", "internal_test");
    for (const w of B2B_PACK.widgets.show) expect(r.allowed.has(`widget:${w}`)).toBe(true);
    expect(r.allowed.has("widget:persona-cards")).toBe(false);
    expect(r.allowed.has("widget:citation-reddit")).toBe(false);
    expect((await resolve("pc", "internal_test")).allowed.has("widget:persona-cards")).toBe(true);
  });

  it("a null class is backfilled to b2c and then behaves exactly as b2c", async () => {
    for (const rt of ["dev", "internal_test", "customer"] as const) {
      const n = await resolve("pn", rt), c = await resolve("pc", rt);
      expect(n.cls).toBe("b2c");
      expect(n.packRef).toBe("b2c@1");
      expect([...n.allowed]).toEqual([...c.allowed]);
    }
  });

  it("C4: an unknown project, or a classless one in active onboarding, is refused (no run sees null)", async () => {
    await expect(resolve("nobody", "dev")).rejects.toMatchObject({ code: "no_project" });
    const r = createRunClassResolver({ projects: reader({ pn: null }), entries: registry, onboardingActive: async () => true });
    await expect(r("pn", "dev")).rejects.toMatchObject({ code: "class_unconfirmed" });
  });

  it("C4: a resumed run uses the pack ref it started under, not the project's class now", async () => {
    const projects = reader({ pb: "b2b2c" }); // changed after the run started under b2b
    const r = createRunClassResolver({ projects, entries: registry, packs: NARROW_PACKS });
    const back = await r("pb", "internal_test", { packRef: "b2b@1" });
    expect(back.cls).toBe("b2b");
    expect(back.packRef).toBe("b2b@1");
    for (const id of NARROW_OUT) expect(back.allowed.has(id)).toBe(false);
    expect((await r("pb", "internal_test")).cls).toBe("b2b2c");
  });

  it("C4: a stored ref that is malformed or from another pack version fails closed", async () => {
    const r = createRunClassResolver({ projects: reader({ pb: "b2b" }), entries: registry });
    await expect(r("pb", "dev", { packRef: "enterprise@1" })).rejects.toMatchObject({ code: "bad_pack_ref" });
    await expect(r("pb", "dev", { packRef: "b2b@2" })).rejects.toMatchObject({ code: "pack_stale" });
  });

  it("gives the pack ref of the class", async () => {
    expect((await resolve("pb", "dev")).packRef).toBe("b2b@1");
    expect((await resolve("pbc", "dev")).packRef).toMatch(PACK_REF_RE);
  });

  it("a class read that throws rejects (fail closed, never the full registry)", async () => {
    const r = createRunClassResolver({ projects: { async businessClass() { throw new Error("db down"); }, async backfillClass() { throw new Error("db down"); } }, entries: registry });
    await expect(r("p", "dev")).rejects.toThrow("db down");
  });

  it("honours a narrower pack", async () => {
    const r = createRunClassResolver({ projects: reader({ pb: "b2b" }), entries: registry, packs: NARROW_PACKS });
    const a = (await r("pb", "internal_test")).allowed;
    for (const id of NARROW_OUT) expect(a.has(id)).toBe(false);
    expect(a.has("linkup:news")).toBe(true);
  });
});

describe("packRefFor", () => {
  it("writes the class and pack version; a null class is backfilled to b2c first", async () => {
    const p = reader({ pb: "b2b", pn: null });
    expect(await packRefFor({ projects: p }, "pb", "listener")).toBe("b2b@1");
    expect(await packRefFor({ projects: p }, "pn", "insight_explore")).toBe("b2c@1");
    expect(await p.businessClass("pn")).toBe("b2c");
  });
  it("C4: onboarding runs read the class without a backfill, and write no ref while it is open", async () => {
    for (const kind of ONBOARDING_RUN_KINDS) {
      const p = reader({ pn: null, pb: "b2b" });
      expect(await packRefFor({ projects: p }, "pn", kind)).toBeUndefined();
      expect(await p.businessClass("pn")).toBeNull();
      expect(await packRefFor({ projects: p }, "pb", kind)).toBe("b2b@1");
    }
    expect([...ONBOARDING_RUN_KINDS].sort()).toEqual(["brief", "onboarding_turn"]);
  });
});

describe("keepAllowed", () => {
  it("keeps allowed ids in order and counts the rest", () => {
    const r = keepAllowed([{ id: "a" }, { id: "b" }, { id: "c" }], (x) => x.id, new Set(["c", "a"]));
    expect(r.kept.map((x) => x.id)).toEqual(["a", "c"]);
    expect(r.dropped).toBe(1);
  });
});
