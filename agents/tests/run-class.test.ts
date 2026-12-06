import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildRegistry } from "../src/registry";
import { B2B_PACK } from "../src/registry/classes/b2b";
import { PACK_REF_RE } from "../src/registry/classes";
import { createRunClassResolver, keepAllowed, packRefFor, resolveRunClass } from "../src/registry/classes/run-class";
import { NARROW_OUT, NARROW_PACKS, classReader as reader } from "./helpers/class-packs";

/** C3 of ADR #179: run paths take their entries from the project's class. No model, no network; the registry is built without files. */
const registry = buildRegistry({ readFile: () => { throw new Error("no file"); } });
const fixture = (cls: string) => JSON.parse(readFileSync(new URL(`./fixtures/classes/${cls}/entries.json`, import.meta.url), "utf8")) as Record<string, string[]>;

describe("resolveRunClass", () => {
  it("a null class runs as b2c until C4 adds the confirm step", () => {
    expect(resolveRunClass(null)).toBe("b2c");
  });
  it("a stored class is kept", () => {
    for (const c of ["b2c", "b2b", "b2b2c"] as const) expect(resolveRunClass(c)).toBe(c);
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

  it("a null class behaves exactly as b2c", async () => {
    for (const rt of ["dev", "internal_test", "customer"] as const) {
      const n = await resolve("pn", rt), c = await resolve("pc", rt);
      expect(n.cls).toBe("b2c");
      expect(n.packRef).toBe("b2c@1");
      expect([...n.allowed]).toEqual([...c.allowed]);
    }
  });

  it("an unknown project resolves as a null class", async () => {
    expect((await resolve("nobody", "dev")).cls).toBe("b2c");
  });

  it("gives the pack ref of the class", async () => {
    expect((await resolve("pb", "dev")).packRef).toBe("b2b@1");
    expect((await resolve("pbc", "dev")).packRef).toMatch(PACK_REF_RE);
  });

  it("a class read that throws rejects (fail closed, never the full registry)", async () => {
    const r = createRunClassResolver({ projects: { async businessClass() { throw new Error("db down"); } }, entries: registry });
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
  it("writes the class and pack version; null is b2c", async () => {
    const p = reader({ pb: "b2b", pn: null });
    expect(await packRefFor(p, "pb")).toBe("b2b@1");
    expect(await packRefFor(p, "pn")).toBe("b2c@1");
  });
});

describe("keepAllowed", () => {
  it("keeps allowed ids in order and counts the rest", () => {
    const r = keepAllowed([{ id: "a" }, { id: "b" }, { id: "c" }], (x) => x.id, new Set(["c", "a"]));
    expect(r.kept.map((x) => x.id)).toEqual(["a", "c"]);
    expect(r.dropped).toBe(1);
  });
});
