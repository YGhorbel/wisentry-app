// Founder chat step 3: one contract for every CapabilityMissStore, run on the memory store (capability-misses.test.ts) and on Postgres
// (capability-misses-pg.test.ts). Not a test file on its own. Each case uses fresh project ids from `project()`; `reset` clears them.
// `store` is read on every call, so a target may swap it in `reset`. crossProject counts distinct non-internal owners
// (app.projects.owner_user_id), so `own` gives a project its owner and `withInternal` builds a store with an internal-owner rule.
// Q2: a project whose id starts with the internal prefix never counts either. Every target's store treats `project("pgtest-...")` as
// internal (its prefix is the target's own project prefix plus `pgtest-`), so its other test projects still count.
import { afterEach, describe, expect, it } from "vitest";
import type { MissInput } from "../src/capability/schema";
import type { CapabilityMissStore } from "../src/capability/store";
import type { IsInternalOwner } from "../src/inbox/store";

export type ContractTarget = {
  store: CapabilityMissStore;
  project: (tag: string) => string;
  /** Gives the project an owner (an app.projects row). A project never given one has no owner. */
  own: (projectId: string, ownerUserId: string) => Promise<void>;
  /** A store on the same rows whose internal-owner rule is `isInternal`. It may switch `store`'s rule too; `reset` restores the default. */
  withInternal: (isInternal: IsInternalOwner) => CapabilityMissStore;
  reset: () => Promise<void>;
};

/** Far in the past, so the range and the prune cut-off never meet a real row. */
const at = (day: number, h = 12, m = 0, s = 0) => new Date(Date.UTC(2001, 2, day, h, m, s));
const RANGE = { from: "2001-03-01", to: "2001-03-31" };
const A: MissInput = { widgetGroup: "cited", closestWidgetId: "citations", reason: "no_match" };
const B: MissInput = { widgetGroup: "cited", closestWidgetId: "citations", reason: "not_showable" };

export function runMissStoreContract(name: string, make: () => ContractTarget | null) {
  const t = make();
  describe.skipIf(!t)(`CapabilityMissStore contract: ${name}`, () => {
    // describe.skipIf still runs this body when t is null, so read t lazily, only inside hooks and tests.
    const project = (tag: string) => t!.project(tag);
    const reset = () => t!.reset();
    const store: CapabilityMissStore = {
      record: (...a) => t!.store.record(...a), forProject: (...a) => t!.store.forProject(...a),
      crossProject: (...a) => t!.store.crossProject(...a), pruneBefore: (...a) => t!.store.pruneBefore(...a),
    };
    afterEach(async () => { await reset(); });

    it("two records with the same key give one row with n = 2", async () => {
      const p = project("same");
      await store.record(p, A, at(5, 9));
      await store.record(p, A, at(5, 18));
      expect(await store.forProject(p, RANGE)).toEqual([{ ...A, day: "2001-03-05", n: 2 }]);
    });

    it("splits on the UTC day: 23:59:59Z and 00:00:00Z give two rows", async () => {
      const p = project("utc");
      await store.record(p, A, at(5, 23, 59, 59));
      await store.record(p, A, at(6, 0, 0, 0));
      expect(await store.forProject(p, RANGE)).toEqual([{ ...A, day: "2001-03-05", n: 1 }, { ...A, day: "2001-03-06", n: 1 }]);
    });

    it("keeps a different reason in its own row", async () => {
      const p = project("reason");
      await store.record(p, A, at(5));
      await store.record(p, B, at(5));
      expect(await store.forProject(p, RANGE)).toEqual([{ ...A, day: "2001-03-05", n: 1 }, { ...B, day: "2001-03-05", n: 1 }]);
    });

    it("never shows one project's rows to another, and honours the day range", async () => {
      const a = project("iso-a"), b = project("iso-b");
      await store.record(a, A, at(5));
      await store.record(a, A, at(20));
      expect(await store.forProject(b, RANGE)).toEqual([]);
      expect(await store.forProject(a, { from: "2001-03-01", to: "2001-03-10" })).toEqual([{ ...A, day: "2001-03-05", n: 1 }]);
    });

    /** One miss in a fresh project held by `owner` (null: a project with no owner). */
    const miss = async (tag: string, owner: string | null, m: MissInput, when: Date) => {
      const p = project(tag);
      if (owner) await t!.own(p, owner);
      await store.record(p, m, when);
      return p;
    };

    it("crossProject drops a bucket seen by 4 owners and keeps one seen by 5", async () => {
      for (let i = 0; i < 4; i++) await miss(`four-${i}`, `own-four-${i}`, A, at(7));
      for (let i = 0; i < 5; i++) { const p = await miss(`five-${i}`, `own-five-${i}`, B, at(7)); if (i === 0) await store.record(p, B, at(7, 13)); }
      expect(await store.crossProject(RANGE)).toEqual([{ ...B, day: "2001-03-07", n: 6, owners: 5 }]);
    });

    it("crossProject counts owners, not projects: five projects held by four owners give nothing", async () => {
      for (let i = 0; i < 5; i++) await miss(`shared-${i}`, `own-${i % 4}`, A, at(7));
      expect(await store.crossProject(RANGE)).toEqual([]);
      await miss("shared-fifth-owner", "own-4", A, at(7));
      expect(await store.crossProject(RANGE)).toEqual([{ ...A, day: "2001-03-07", n: 6, owners: 5 }]);
    });

    it("crossProject never counts a project with no owner, in the threshold or in n", async () => {
      for (let i = 0; i < 4; i++) await miss(`owned-${i}`, `own-${i}`, A, at(7));
      for (let i = 0; i < 3; i++) await miss(`unowned-${i}`, null, A, at(7));
      expect(await store.crossProject(RANGE)).toEqual([]);
      await miss("owned-4", "own-4", A, at(7));
      expect(await store.crossProject(RANGE)).toEqual([{ ...A, day: "2001-03-07", n: 5, owners: 5 }]);
    });

    it("crossProject leaves internal owners out of the threshold and out of n", async () => {
      for (let i = 0; i < 4; i++) await miss(`ext-${i}`, `own-${i}`, A, at(7));
      for (let i = 0; i < 2; i++) await miss(`team-${i}`, `team-${i}`, A, at(7));
      expect(await store.crossProject(RANGE)).toEqual([{ ...A, day: "2001-03-07", n: 6, owners: 6 }]);
      const strict = t!.withInternal((o) => o.startsWith("team-"));
      expect(await strict.crossProject(RANGE)).toEqual([]);
      await miss("ext-4", "own-4", A, at(7));
      expect(await strict.crossProject(RANGE)).toEqual([{ ...A, day: "2001-03-07", n: 5, owners: 5 }]);
    });

    it("crossProject leaves pgtest- projects out of the threshold and out of n (Q2)", async () => {
      for (let i = 0; i < 4; i++) await miss(`int-${i}`, `own-${i}`, A, at(7));
      await miss("pgtest-a", "own-4", A, at(7));
      await miss("pgtest-b", "own-0", A, at(7));
      expect(await store.crossProject(RANGE)).toEqual([]);
      await miss("int-4", "own-4", A, at(7));
      expect(await store.crossProject(RANGE)).toEqual([{ ...A, day: "2001-03-07", n: 5, owners: 5 }]);
    });

    it("crossProject never goes below 5 owners, whatever the caller asks", async () => {
      for (let i = 0; i < 2; i++) await miss(`two-${i}`, `own-two-${i}`, A, at(8));
      expect(await store.crossProject(RANGE, 2)).toEqual([]);
      expect(await store.crossProject(RANGE, 0)).toEqual([]);
    });

    it("crossProject honours a caller floor above 5", async () => {
      for (let i = 0; i < 6; i++) await miss(`six-${i}`, `own-six-${i}`, A, at(9));
      expect(await store.crossProject(RANGE, 7)).toEqual([]);
      expect(await store.crossProject(RANGE, 6)).toEqual([{ ...A, day: "2001-03-09", n: 6, owners: 6 }]);
    });

    it("pruneBefore deletes only days before the cut-off, at most `limit` rows a call", async () => {
      const p = project("prune");
      await store.record(p, A, at(1));
      await store.record(p, A, at(2));
      await store.record(p, A, at(3));
      await store.record(p, A, at(10));
      expect(await store.pruneBefore({ before: at(10, 0), limit: 2 })).toBe(2);
      expect(await store.pruneBefore({ before: at(10, 0), limit: 2 })).toBe(1);
      expect(await store.pruneBefore({ before: at(10, 0), limit: 2 })).toBe(0);
      expect(await store.forProject(p, RANGE)).toEqual([{ ...A, day: "2001-03-10", n: 1 }]);
    });

    it("refuses an input that is not ids and enums", async () => {
      const p = project("bad");
      await expect(store.record(p, { ...A, text: "my secret idea" } as never, at(5))).rejects.toThrow();
      await expect(store.record(p, { ...A, reason: "other" } as never, at(5))).rejects.toThrow();
      expect(await store.forProject(p, RANGE)).toEqual([]);
    });
  });
}
