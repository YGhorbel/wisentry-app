import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { assertRegistry, buildRegistry, RegistryEntrySchema, type RegistryEntry } from "../src/registry";
import { B2B_PACK } from "../src/registry/classes/b2b";
import { B2B2C_PACK } from "../src/registry/classes/b2b2c";
import { B2C_PACK } from "../src/registry/classes/b2c";
import { BACKFILL_CLASS, CLASS_PACKS, classOrNull, entriesFor, packList } from "../src/registry/classes";
import { BUSINESS_CLASSES, ClassPackSchema, PEOPLE_DATA_UNBLOCKED, WORKFLOW_IDS, type ClassPack } from "../src/registry/classes/schema";
import { RUN_TYPES } from "../src/registry/schema";

/**
 * C1 of ADR #179 (D3, D4): one typed pack per business class, checked at boot by `assertRegistry`. Packs only filter the one registry; every
 * refusal names ids only. No model, no network: the registry is built with a file reader that throws, as in registry.test.ts.
 */
const noFile = () => { throw new Error("no file"); };
const registry = buildRegistry({ readFile: noFile });
const ids = (es: RegistryEntry[]) => es.map((e) => e.id);
const fixture = (cls: string) => JSON.parse(readFileSync(new URL(`./fixtures/classes/${cls}/entries.json`, import.meta.url), "utf8")) as Record<string, string[]>;
const pack = (over: Partial<ClassPack> = {}): ClassPack => ({ ...B2B_PACK, ...over });
const entry = (over: Partial<RegistryEntry> = {}): RegistryEntry => ({
  id: "x", kind: "source", name: "X", description: "x", risk: ["read_public"], terms: "needs_review", envNames: [], hosts: [],
  access: "read", runTypes: ["internal_test"], classes: "all", enabled: () => false, ...over,
});
/** Each refusal names ids only: no env value, no description text, no host. */
const refuses = (entries: RegistryEntry[], packs: ClassPack[], msg: string) => {
  let err: unknown;
  try { assertRegistry(entries, {}, packs); } catch (e) { err = e; }
  expect(err, msg).toBeInstanceOf(Error);
  expect((err as Error).message).toBe(msg);
};

describe("the shipped packs", () => {
  it("one pack per class, each valid and at version 1 or above", () => {
    expect(Object.keys(CLASS_PACKS).sort()).toEqual([...BUSINESS_CLASSES].sort());
    for (const cls of BUSINESS_CLASSES) {
      expect(CLASS_PACKS[cls].id).toBe(cls);
      expect(ClassPackSchema.safeParse(CLASS_PACKS[cls]).success, cls).toBe(true);
    }
    expect(packList()).toEqual([B2C_PACK, B2B_PACK, B2B2C_PACK]);
  });
  it("pass the boot assert against the built registry, which is what loadRegistry runs", () => {
    expect(() => assertRegistry(registry, {})).not.toThrow();
    expect(() => assertRegistry(registry, {}, packList())).not.toThrow();
  });
  it("start narrow: no people data, the code default caps, every quote suspends, founder approves new sources and class changes", () => {
    for (const p of packList()) {
      expect(p.data.peopleData).toEqual({ on: false });
      expect(p.caps).toEqual({ dayProjectUsd: 1, monthProjectUsd: 5 });
      expect(p.approvals).toEqual({ quoteAboveUsd: 0, newSource: "founder", classChange: "founder" });
    }
    expect(PEOPLE_DATA_UNBLOCKED).toBe(false);
  });
  it("labels are ids only, one per class", () => {
    expect(packList().map((p) => p.labels.audienceNoun)).toEqual(["customers", "buyers", "partners_and_users"]);
  });
  it("marketplace is a b2b2c trait only (Q2), and no trait sits in two packs", () => {
    expect(B2B2C_PACK.traits).toContain("marketplace");
    expect(B2C_PACK.traits).not.toContain("marketplace");
    expect(B2B_PACK.traits).not.toContain("marketplace");
    const all = packList().flatMap((p) => p.traits);
    expect(new Set(all).size).toBe(all.length);
  });
  it("b2b and b2b2c hide persona-cards and citation-reddit until arch checks them (#182 P2)", () => {
    for (const p of [B2B_PACK, B2B2C_PACK]) {
      expect(p.widgets.show).not.toContain("persona-cards");
      expect(p.widgets.show).not.toContain("citation-reddit");
    }
    expect(B2C_PACK.widgets.show).toContain("persona-cards");
  });
});

describe("the classes field on every registry entry", () => {
  it("is required, with no default", () => {
    const { classes: _drop, ...rest } = entry();
    void _drop;
    expect(RegistryEntrySchema.safeParse(rest).success).toBe(false);
    expect(RegistryEntrySchema.safeParse(entry({ classes: [] })).success).toBe(false);
    expect(RegistryEntrySchema.safeParse(entry({ classes: ["b2b"] })).success).toBe(true);
    expect(RegistryEntrySchema.safeParse(entry({ classes: ["b2x" as never] })).success).toBe(false);
  });
  it("is set on every built entry; only the two consumer widgets are tagged b2c only", () => {
    for (const e of registry) expect(e.classes, e.id).toBeDefined();
    expect(registry.filter((e) => e.classes !== "all").map((e) => [e.id, e.classes])).toEqual([
      ["widget:persona-cards", ["b2c"]], ["widget:citation-reddit", ["b2c"]],
    ]);
  });
  it("read_people_data is a risk word", () => {
    expect(RegistryEntrySchema.safeParse(entry({ risk: ["read_people_data"] })).success).toBe(true);
  });
});

describe("boot refusals (D3), one per rule, naming ids only", () => {
  const known = registry;
  it("1. a pack names an entry the registry does not hold", () => {
    refuses(known, [pack({ entries: { allow: [...B2B_PACK.entries.allow, "x"] } })], 'class pack "b2b" names unknown entry "x"');
  });
  it("1b. a shown widget whose entry the registry does not hold", () => {
    refuses(known.filter((e) => e.id !== "widget:share"), [pack()], 'class pack "b2b" names unknown entry "widget:share"');
  });
  it("1c. a widget entry listed in entries.allow instead of widgets.show", () => {
    refuses(known, [pack({ entries: { allow: [...B2B_PACK.entries.allow, "widget:share"] } })], 'class pack "b2b" lists widget entry "widget:share" in entries.allow');
  });
  it("2. a class mismatch: an allowed entry tagged for other classes", () => {
    const tagged = known.map((e) => (e.id === "getBrief" ? { ...e, classes: ["b2c" as const] } : e));
    refuses(tagged, [pack()], 'registry entry "getBrief" is not allowed for class "b2b"');
    refuses(known, [pack({ widgets: { ...B2B_PACK.widgets, show: [...B2B_PACK.widgets.show, "persona-cards"] } })],
      'registry entry "widget:persona-cards" is not allowed for class "b2b"');
  });
  it("3. an allowed entry whose terms are blocked", () => {
    refuses(known, [pack({ entries: { allow: [...B2B_PACK.entries.allow, "chatgpt-ui-scrape"] } })], 'class pack "b2b" allows blocked entry "chatgpt-ui-scrape"');
  });
  it("4. any entry with read_people_data while people data is blocked, and a pack that turns it on", () => {
    refuses([...known, entry({ id: "people-x", risk: ["read_people_data"] })], [], 'registry entry "people-x" has risk read_people_data, refused until brick 11 is unblocked');
    const on = { on: true as const, lawfulBasis: "consent" as const, assessmentRef: "dpia-1", retentionDays: 30 };
    refuses(known, [pack({ data: { peopleData: on } })], 'class pack "b2b" turns people data on, refused until brick 11 is unblocked');
  });
  it("5. a chip that is not showable or not shown, or a widget id the mirror does not hold", () => {
    refuses(known, [pack({ widgets: { ...B2B_PACK.widgets, chips: ["kpis"] } })], 'class pack "b2b" has chip "kpis" that is not showable or not shown');
    const noShare = B2B_PACK.widgets.show.filter((w) => w !== "share");
    refuses(known, [pack({ widgets: { show: noShare, chips: ["share"] } })], 'class pack "b2b" has chip "share" that is not showable or not shown');
    refuses(known, [pack({ widgets: { ...B2B_PACK.widgets, show: [...B2B_PACK.widgets.show, "made-up" as never] } })], 'class pack "b2b" shows widget "made-up" that is not in the mirror');
  });
  it("6. a cap above the code defaults, a defaultObjective outside the objectives, or a quote gate removed", () => {
    refuses(known, [pack({ caps: { dayProjectUsd: 2, monthProjectUsd: 5 } })], 'class pack "b2b" has a cap above the code default');
    refuses(known, [pack({ caps: { dayProjectUsd: 1, monthProjectUsd: 6 } })], 'class pack "b2b" has a cap above the code default');
    refuses(known, [pack({ plan: { ...B2B_PACK.plan, objectives: ["demand"], defaultObjective: "competitors" } })], 'class pack "b2b" has a defaultObjective outside its objectives');
    refuses(known, [pack({ approvals: { ...B2B_PACK.approvals, quoteAboveUsd: 0.5 } })], 'class pack "b2b" raises quoteAboveUsd above the code default');
  });
  it("a banned host on a pack-only entry is refused like any other", () => {
    const only = entry({ id: "b2b-only", classes: ["b2b"], hosts: ["linkedin.com"] });
    refuses([...known, only], [pack({ entries: { allow: [...B2B_PACK.entries.allow, "b2b-only"] } })], 'registry entry "b2b-only" calls a banned host (rule R5)');
  });
  it("a malformed pack, a repeated pack and a trait in two packs", () => {
    refuses(known, [pack({ version: 0 })], 'class pack "b2b" is malformed: version');
    refuses(known, [pack({ plan: { ...B2B_PACK.plan, workflows: ["madeUpRun" as never] } })], 'class pack "b2b" is malformed: plan.workflows.0');
    refuses(known, [pack(), pack()], 'class pack "b2b" appears twice');
    refuses(known, [B2C_PACK, pack({ traits: ["e_commerce"] })], 'trait "e_commerce" belongs to more than one class pack');
  });
});

describe("entriesFor (golden, 3 classes by 3 run types)", () => {
  for (const cls of BUSINESS_CLASSES) {
    it(`${cls} matches tests/fixtures/classes/${cls}/entries.json`, () => {
      const want = fixture(cls);
      expect(Object.keys(want)).toEqual([...RUN_TYPES]);
      for (const rt of RUN_TYPES) expect(ids(entriesFor(registry, cls, rt)), `${cls} ${rt}`).toEqual(want[rt]);
    });
  }
  it("b2c equals today's registry filtered by run types and terms, so the backfill to b2c is a no-op (Q13)", () => {
    expect(BACKFILL_CLASS).toBe("b2c");
    for (const rt of RUN_TYPES) {
      const today = registry.filter((e) => e.runTypes.includes(rt) && e.terms !== "blocked");
      expect(ids(entriesFor(registry, "b2c", rt)), rt).toEqual(ids(today));
    }
  });
  it("every pack allows decision_log, the founder chat memory tool (founder decision 2026-11-25, Q3 a)", () => {
    for (const p of packList()) expect(p.entries.allow, p.id).toContain("decision_log");
    for (const cls of BUSINESS_CLASSES) expect(ids(entriesFor(registry, cls, "dev")), cls).toContain("decision_log");
  });
  it("b2b and b2b2c are never wider than b2c", () => {
    for (const rt of RUN_TYPES) {
      const b2c = new Set(ids(entriesFor(registry, "b2c", rt)));
      for (const cls of ["b2b", "b2b2c"] as const) for (const id of ids(entriesFor(registry, cls, rt))) expect(b2c.has(id), `${cls} ${id}`).toBe(true);
    }
  });
  it("fails closed: a NULL class gets no entries, and an entry outside the pack never comes back", () => {
    for (const rt of RUN_TYPES) expect(entriesFor(registry, null, rt)).toEqual([]);
    const extra = entry({ id: "not-in-any-pack", terms: "ok", termsCheckedOn: "2026-11-19", runTypes: ["dev", "internal_test", "customer"] });
    for (const cls of BUSINESS_CLASSES) expect(ids(entriesFor([...registry, extra], cls, "customer"))).not.toContain("not-in-any-pack");
  });
  it("never returns an entry whose own run types or terms forbid the run type", () => {
    const wide = registry.map((e) => (e.id === "bing" ? { ...e, runTypes: ["dev", "internal_test", "customer"] as RegistryEntry["runTypes"] } : e));
    expect(ids(entriesFor(wide, "b2c", "customer"))).not.toContain("bing"); // needs_review never reaches a customer run
  });
});

describe("classOrNull reads a stored class at a boundary", () => {
  it("keeps a known class, turns NULL into null, and refuses anything else", () => {
    expect(classOrNull("b2b")).toBe("b2b");
    expect(classOrNull(null)).toBeNull();
    expect(classOrNull(undefined)).toBeNull();
    expect(() => classOrNull("enterprise")).toThrow(/unknown business class/);
    expect(() => classOrNull("enterprise")).not.toThrow(/enterprise/);
  });
});

describe("WORKFLOW_IDS matches the workflows in src", () => {
  const SRC = new URL("../src/", import.meta.url).pathname;
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : []; });
  it("every createWorkflow id is listed, and nothing else", () => {
    const files = walk(SRC).filter((p) => !p.startsWith(join(SRC, "harness")));
    const found: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(/\bcreateWorkflow\(\{\s*id:\s*([^,]+),/g)) {
        const expr = m[1].trim();
        const literals = [...expr.matchAll(/"([A-Za-z]+)"/g)].map((x) => x[1]).filter((s) => !["segments"].includes(s));
        if (literals.length) { found.push(...literals); continue; }
        const dirText = walk(dirname(f)).map((p) => readFileSync(p, "utf8")).join("\n");
        const value = new RegExp(`export const ${expr} = "([A-Za-z]+)"`).exec(dirText)?.[1];
        found.push(value ?? `${f}:computed`);
      }
    }
    expect(found.sort()).toEqual([...WORKFLOW_IDS].sort());
  });
});
