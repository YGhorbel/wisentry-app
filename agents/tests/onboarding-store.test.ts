import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { StaleRecordError, memoryOnboardingStore, pgOnboardingStore, type OnboardingStore } from "../src/onboarding/store";

function contract(name: string, make: () => Promise<{ store: OnboardingStore; id: string }>) {
  describe(name, () => {
    it("creates once, saves with a revision check, and loses a race loudly", async () => {
      const { store, id } = await make();
      const a = await store.getOrCreate(id, `onb_${id}`);
      expect(a).toMatchObject({ rev: 0, turns: 0, status: "active" });
      expect((await store.getOrCreate(id, "ignored")).threadId).toBe(`onb_${id}`);
      await store.save({ ...a, rev: 1, turns: 1, asked: { product: 1 }, lastPlan: { action: "ask", field: "product" } });
      const b = (await store.get(id))!;
      expect(b).toMatchObject({ rev: 1, turns: 1, asked: { product: 1 }, lastPlan: { action: "ask", field: "product" } });
      await expect(store.save({ ...a, rev: 1, turns: 5 })).rejects.toBeInstanceOf(StaleRecordError);
      await expect(store.save({ ...b, rev: 5 })).rejects.toBeInstanceOf(StaleRecordError);
      await store.save({ ...b, rev: 2, status: "finalized", finalBriefVersion: 3 });
      expect(await store.get(id)).toMatchObject({ status: "finalized", finalBriefVersion: 3 });
    });
  });
}

contract("memory onboarding store", async () => ({ store: memoryOnboardingStore(), id: "p-mem" }));

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
describe.skipIf(!pool)("postgres onboarding store (needs DATABASE_URL and the migrated schema)", () => {
  const id = `test-${Date.now()}`;
  contract("pg", async () => ({ store: pgOnboardingStore(pool!), id }));
  afterAll(async () => { await pool!.query("DELETE FROM app.onboardings WHERE project_id = $1", [id]); await pool!.end(); });
});
