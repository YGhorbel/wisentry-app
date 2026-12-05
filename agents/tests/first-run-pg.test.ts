// A3: app.first_runs on a real Postgres. Needs DATABASE_URL and the migrated schema (npm run db:migrate, through 0045); without it, it is skipped.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { FIRST_RUN_STALE_MS, pgFirstRunStore } from "../src/projects/first-run";
import { deleteProjectData } from "../src/privacy/delete";

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const made: string[] = [];
const fresh = () => { const p = `pgtest-firstrun-${Math.random().toString(36).slice(2, 10)}`; made.push(p); return p; };
const T = (m: number) => new Date(Date.UTC(2026, 10, 19, 9, m));
const cutOff = (at: Date) => new Date(at.getTime() - FIRST_RUN_STALE_MS);
const FAILED = { seed: { state: "failed" as const, code: "error" } };

describe.skipIf(!pool)("first_runs store (pg)", () => {
  afterAll(async () => { for (const p of made) await deleteProjectData(pool!, p); await pool?.end(); });

  it("claims once, even when two claims race", async () => {
    const s = pgFirstRunStore(pool!);
    const p = fresh();
    const got = await Promise.all([s.claim(p, T(0)), s.claim(p, T(0))]);
    expect(got.filter(Boolean)).toHaveLength(1);
    expect(await s.claim(p, T(1))).toBe(false);
    expect(await s.get(p)).toMatchObject({ status: "running", steps: {} });
  });

  it("finish writes the steps once; a later finish does not overwrite them", async () => {
    const s = pgFirstRunStore(pool!);
    const p = fresh();
    await s.claim(p, T(0));
    await s.finish(p, "failed", { seed: { state: "failed", code: "error" }, crawl: { state: "done" }, gsc: { state: "skipped", code: "not_connected" } }, T(2), T(0));
    await s.finish(p, "done", { seed: { state: "done" } }, T(3), T(0));
    const r = await s.get(p);
    expect(r).toMatchObject({ status: "failed", steps: { seed: { state: "failed", code: "error" }, crawl: { state: "done" } } });
    expect(r!.finishedAt?.toISOString()).toBe(T(2).toISOString());
  });

  it("keeps the pack ref the run was claimed under (0045), and refuses a malformed one", async () => {
    const s = pgFirstRunStore(pool!);
    const p = fresh();
    expect(await s.claim(p, T(0), "b2b@1")).toBe(true);
    expect((await s.get(p))?.packRef).toBe("b2b@1");
    await expect(s.claim(fresh(), T(0), "enterprise@1")).rejects.toThrow();
  });

  it("a retry claim takes over a failed row in one statement: steps cleared, new start time and pack ref", async () => {
    const s = pgFirstRunStore(pool!);
    const p = fresh();
    await s.claim(p, T(0), "b2c@1");
    await s.finish(p, "failed", FAILED, T(1), T(0));
    expect(await s.claim(p, T(2))).toBe(false); // a plain claim still refuses it
    expect(await s.claim(p, T(2), "b2b@1", cutOff(T(2)))).toBe(true);
    const r = await s.get(p);
    expect(r).toMatchObject({ status: "running", steps: {}, packRef: "b2b@1" });
    expect(r!.startedAt.toISOString()).toBe(T(2).toISOString());
    expect(r!.finishedAt).toBeUndefined();
  });

  it("a retry claim takes over a running row only past the stale cut-off, and never a done row", async () => {
    const s = pgFirstRunStore(pool!);
    const p = fresh();
    await s.claim(p, T(0));
    expect(await s.claim(p, T(29), undefined, cutOff(T(29)))).toBe(false);
    expect(await s.claim(p, T(31), undefined, cutOff(T(31)))).toBe(true);
    await s.finish(p, "done", {}, T(32), T(31));
    expect(await s.claim(p, T(59), undefined, cutOff(T(59)))).toBe(false);
    expect((await s.get(p))?.status).toBe("done");
  });

  it("two retry claims racing on a failed row: exactly one wins", async () => {
    const s = pgFirstRunStore(pool!);
    const p = fresh();
    await s.claim(p, T(0));
    await s.finish(p, "failed", FAILED, T(1), T(0));
    const got = await Promise.all([s.claim(p, T(2), "b2c@1", cutOff(T(2))), s.claim(p, T(2), "b2b@1", cutOff(T(2)))]);
    expect(got.filter(Boolean)).toHaveLength(1);
    expect((await s.get(p))?.status).toBe("running");
  });

  it("a finish from the claim that was taken over writes nothing", async () => {
    const s = pgFirstRunStore(pool!);
    const p = fresh();
    await s.claim(p, T(0));
    await s.claim(p, T(31), undefined, cutOff(T(31)));
    await s.finish(p, "failed", FAILED, T(32), T(0));
    expect((await s.get(p))?.status).toBe("running");
    await s.finish(p, "done", {}, T(33), T(31));
    expect((await s.get(p))?.status).toBe("done");
  });

  it("project deletion removes the row", async () => {
    const s = pgFirstRunStore(pool!);
    const p = fresh();
    await s.claim(p, T(0));
    await deleteProjectData(pool!, p);
    expect(await s.get(p)).toBeUndefined();
  });
});
