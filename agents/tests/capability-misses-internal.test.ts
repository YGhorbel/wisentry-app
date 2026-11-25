// Founder rule Q2 (2026-11-25): internal owners never count in the capability-miss cross-project counts. An internal owner is an
// owner id listed in INTERNAL_OWNER_IDS (comma-separated, empty by default) or any project whose id starts with `pgtest-`.
// Raw miss rows are still recorded; the rule applies at read time. Memory store only: no database, no network, no model.
import { describe, expect, it } from "vitest";
import {
  INTERNAL_OWNER_IDS_ENV, INTERNAL_PROJECT_PREFIX, internalOwnerRule, internalOwnerRuleFromEnv, isInternalProject, parseInternalOwnerIds,
} from "../src/capability/internal-owner";
import type { MissInput } from "../src/capability/schema";
import { createMemoryCapabilityMissStore } from "../src/capability/store-memory";

const RANGE = { from: "2001-03-01", to: "2001-03-31" };
const DAY = new Date(Date.UTC(2001, 2, 7, 12));
const A: MissInput = { widgetGroup: "cited", closestWidgetId: "citations", reason: "no_match" };

/** A memory store plus a helper that records one miss in a project held by `owner`. */
function setup(env: Record<string, string | undefined> = {}) {
  const owners = new Map<string, string>();
  const store = createMemoryCapabilityMissStore({ ownerOf: (p) => owners.get(p) ?? null, isInternalOwner: internalOwnerRuleFromEnv(env) });
  const miss = async (projectId: string, owner: string) => { owners.set(projectId, owner); await store.record(projectId, A, DAY); };
  return { store, miss };
}

describe("parseInternalOwnerIds", () => {
  it("reads a comma-separated list, trimmed, without blanks or repeats", () => {
    expect(parseInternalOwnerIds(" owner-a , owner-b,,owner-a ")).toEqual(["owner-a", "owner-b"]);
  });

  it("gives an empty list for an unset, empty or blank value", () => {
    for (const raw of [undefined, "", "  ", " , ,"]) expect(parseInternalOwnerIds(raw)).toEqual([]);
  });

  it("refuses an id longer than an owner id can be, without echoing the value", () => {
    const long = `x${"y".repeat(200)}`;
    expect(() => parseInternalOwnerIds(long)).toThrow(INTERNAL_OWNER_IDS_ENV);
    try { parseInternalOwnerIds(long); } catch (e) { expect(String(e)).not.toContain(long); }
  });
});

describe("internal owner rule", () => {
  it("calls only the listed owners internal", () => {
    const rule = internalOwnerRule(["owner-a"]);
    expect(rule("owner-a")).toBe(true);
    expect(rule("owner-b")).toBe(false);
  });

  it("reads INTERNAL_OWNER_IDS from the env", () => {
    const rule = internalOwnerRuleFromEnv({ [INTERNAL_OWNER_IDS_ENV]: "owner-a,owner-b" });
    expect([rule("owner-a"), rule("owner-b"), rule("owner-c")]).toEqual([true, true, false]);
  });

  it("calls a project internal when its id starts with pgtest-", () => {
    expect(INTERNAL_PROJECT_PREFIX).toBe("pgtest-");
    expect(isInternalProject("pgtest-capmiss-1")).toBe(true);
    expect(isInternalProject("acme-pgtest-1")).toBe(false);
    expect(isInternalProject("pgtest")).toBe(false);
  });
});

describe("crossProject with the Q2 internal owner rule", () => {
  it("leaves out an internal owner's misses, in the threshold and in n", async () => {
    const { store, miss } = setup({ [INTERNAL_OWNER_IDS_ENV]: "founder-1,founder-2" });
    for (let i = 0; i < 4; i++) await miss(`p-${i}`, `own-${i}`);
    await miss("p-founder-1", "founder-1");
    await miss("p-founder-2", "founder-2");
    expect(await store.crossProject(RANGE)).toEqual([]);
    await miss("p-4", "own-4");
    expect(await store.crossProject(RANGE)).toEqual([{ ...A, day: "2001-03-07", n: 5, owners: 5 }]);
  });

  it("leaves out a pgtest- project's misses, even when its owner is a normal owner elsewhere", async () => {
    const { store, miss } = setup();
    for (let i = 0; i < 4; i++) await miss(`p-${i}`, `own-${i}`);
    await miss("pgtest-capmiss-x", "own-4");
    await miss("pgtest-capmiss-y", "own-0");
    expect(await store.crossProject(RANGE)).toEqual([]);
    await miss("p-4", "own-4");
    expect(await store.crossProject(RANGE)).toEqual([{ ...A, day: "2001-03-07", n: 5, owners: 5 }]);
  });

  it("still counts normal owners when the list names someone else", async () => {
    const { store, miss } = setup({ [INTERNAL_OWNER_IDS_ENV]: "founder-1" });
    for (let i = 0; i < 5; i++) await miss(`p-${i}`, `own-${i}`);
    expect(await store.crossProject(RANGE)).toEqual([{ ...A, day: "2001-03-07", n: 5, owners: 5 }]);
  });

  it("an empty list changes nothing: the same buckets as a store with no rule", async () => {
    const withEnv = setup({ [INTERNAL_OWNER_IDS_ENV]: "" });
    const plain = createMemoryCapabilityMissStore({ ownerOf: (p) => (p.startsWith("p-") ? `own-${p.slice(2)}` : null) });
    for (let i = 0; i < 6; i++) { await withEnv.miss(`p-${i}`, `own-${i}`); await plain.record(`p-${i}`, A, DAY); }
    const expected = [{ ...A, day: "2001-03-07", n: 6, owners: 6 }];
    expect(await withEnv.store.crossProject(RANGE)).toEqual(expected);
    expect(await plain.crossProject(RANGE)).toEqual(expected);
  });

  it("still records the raw rows of internal owners and pgtest- projects", async () => {
    const { store, miss } = setup({ [INTERNAL_OWNER_IDS_ENV]: "founder-1" });
    await miss("p-founder", "founder-1");
    await miss("pgtest-raw", "own-0");
    expect(await store.forProject("p-founder", RANGE)).toEqual([{ ...A, day: "2001-03-07", n: 1 }]);
    expect(await store.forProject("pgtest-raw", RANGE)).toEqual([{ ...A, day: "2001-03-07", n: 1 }]);
  });
});
