// Founder chat step 3: one contract for every CapabilityMissStore, run on the memory store (capability-misses.test.ts) and on Postgres
// (capability-misses-pg.test.ts). Not a test file on its own. Each case uses fresh project ids from `project()`; `reset` clears them.
// `store` is read on every call, so a target may swap it in `reset`.
import { afterEach, describe, expect, it } from "vitest";
import type { MissInput } from "../src/capability/schema";
import type { CapabilityMissStore } from "../src/capability/store";

export type ContractTarget = { store: CapabilityMissStore; project: (tag: string) => string; reset: () => Promise<void> };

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

    it("crossProject drops a bucket seen in 4 projects and keeps one seen in 5", async () => {
      for (let i = 0; i < 4; i++) await store.record(project(`four-${i}`), A, at(7));
      for (let i = 0; i < 5; i++) { const p = project(`five-${i}`); await store.record(p, B, at(7)); if (i === 0) await store.record(p, B, at(7, 13)); }
      expect(await store.crossProject(RANGE)).toEqual([{ ...B, day: "2001-03-07", n: 6, projects: 5 }]);
    });

    it("crossProject never goes below 5 projects, whatever the caller asks", async () => {
      for (let i = 0; i < 2; i++) await store.record(project(`two-${i}`), A, at(8));
      expect(await store.crossProject(RANGE, 2)).toEqual([]);
      expect(await store.crossProject(RANGE, 0)).toEqual([]);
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
