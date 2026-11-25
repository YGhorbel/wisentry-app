// Founder chat step 2: one contract for every FirstRunStore, run on the memory store (first-run-store.test.ts) and on app.first_runs in
// Postgres (first-run-pg.test.ts). Not a test file on its own. Each case uses a fresh project id from `project()`; the store keeps no
// cross-project state, so no case reads another file's rows.
import { describe, expect, it } from "vitest";
import { FIRST_RUN_STALE_MS, type FirstRunSteps, type FirstRunStore } from "../src/projects/first-run";

export type FirstRunTarget = { store: FirstRunStore; project: () => string };

const T = (m: number) => new Date(Date.UTC(2026, 10, 19, 9, m));
const cutOff = (at: Date) => new Date(at.getTime() - FIRST_RUN_STALE_MS);
const FAILED = { seed: { state: "failed" as const, code: "error" } };

export function runFirstRunContract(name: string, make: () => FirstRunTarget | null) {
  const t = make();
  describe.skipIf(!t)(`FirstRunStore contract: ${name}`, () => {
    // describe.skipIf still runs this body when t is null, so read t lazily, only inside tests.
    const s = () => t!.store;

    it("claims once, even when two claims race", async () => {
      const p = t!.project();
      const got = await Promise.all([s().claim(p, T(0)), s().claim(p, T(0))]);
      expect(got.filter(Boolean)).toHaveLength(1);
      expect(await s().claim(p, T(1))).toBe(false);
      expect(await s().get(p)).toMatchObject({ status: "running", steps: {} });
      expect(await s().get(t!.project())).toBeUndefined();
    });

    it("finish writes the steps once; a later finish does not overwrite them", async () => {
      const p = t!.project();
      await s().claim(p, T(0));
      await s().finish(p, "failed", { seed: { state: "failed", code: "error" }, crawl: { state: "done" }, gsc: { state: "skipped", code: "not_connected" } }, T(2), T(0));
      await s().finish(p, "done", { seed: { state: "done" } }, T(3), T(0));
      const r = await s().get(p);
      expect(r).toMatchObject({ status: "failed", steps: { seed: { state: "failed", code: "error" }, crawl: { state: "done" } } });
      expect(r!.finishedAt?.toISOString()).toBe(T(2).toISOString());
    });

    it("finish refuses steps outside the schema and writes nothing", async () => {
      const p = t!.project();
      await s().claim(p, T(0));
      await expect(s().finish(p, "done", { seed: { state: "done", note: "free text" } } as unknown as FirstRunSteps, T(1), T(0))).rejects.toThrow();
      await expect(s().finish(p, "done", { brief: { state: "done" } } as unknown as FirstRunSteps, T(1), T(0))).rejects.toThrow();
      expect(await s().get(p)).toMatchObject({ status: "running", steps: {} });
    });

    it("keeps the pack ref the run was claimed under (0045), and refuses a malformed one", async () => {
      const p = t!.project();
      expect(await s().claim(p, T(0), "b2b@1")).toBe(true);
      expect((await s().get(p))?.packRef).toBe("b2b@1");
      const q = t!.project();
      await expect(s().claim(q, T(0), "enterprise@1")).rejects.toThrow();
      expect(await s().get(q)).toBeUndefined();
    });

    it("a retry claim takes over a failed row in one statement: steps cleared, new start time and pack ref", async () => {
      const p = t!.project();
      await s().claim(p, T(0), "b2c@1");
      await s().finish(p, "failed", FAILED, T(1), T(0));
      expect(await s().claim(p, T(2))).toBe(false); // a plain claim still refuses it
      expect(await s().claim(p, T(2), "b2b@1", cutOff(T(2)))).toBe(true);
      const r = await s().get(p);
      expect(r).toMatchObject({ status: "running", steps: {}, packRef: "b2b@1" });
      expect(r!.startedAt.toISOString()).toBe(T(2).toISOString());
      expect(r!.finishedAt).toBeUndefined();
    });

    it("a retry claim takes over a running row only past the stale cut-off, and never a done row", async () => {
      const p = t!.project();
      await s().claim(p, T(0));
      expect(await s().claim(p, T(29), undefined, cutOff(T(29)))).toBe(false);
      expect(await s().claim(p, T(31), undefined, cutOff(T(31)))).toBe(true);
      await s().finish(p, "done", {}, T(32), T(31));
      expect(await s().claim(p, T(59), undefined, cutOff(T(59)))).toBe(false);
      expect((await s().get(p))?.status).toBe("done");
    });

    it("two retry claims racing on a failed row: exactly one wins", async () => {
      const p = t!.project();
      await s().claim(p, T(0));
      await s().finish(p, "failed", FAILED, T(1), T(0));
      const got = await Promise.all([s().claim(p, T(2), "b2c@1", cutOff(T(2))), s().claim(p, T(2), "b2b@1", cutOff(T(2)))]);
      expect(got.filter(Boolean)).toHaveLength(1);
      expect((await s().get(p))?.status).toBe("running");
    });

    it("a finish from the claim that was taken over writes nothing", async () => {
      const p = t!.project();
      await s().claim(p, T(0));
      await s().claim(p, T(31), undefined, cutOff(T(31)));
      await s().finish(p, "failed", FAILED, T(32), T(0));
      expect((await s().get(p))?.status).toBe("running");
      await s().finish(p, "done", {}, T(33), T(31));
      expect((await s().get(p))?.status).toBe("done");
    });
  });
}
