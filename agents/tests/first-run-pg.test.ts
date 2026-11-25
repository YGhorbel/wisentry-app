// A3: app.first_runs on a real Postgres. Needs DATABASE_URL and the migrated schema (npm run db:migrate, through 0045); without it, it is skipped.
// The store's behaviour is the shared contract in first-run-contract.ts (also run on the memory store); only the deletion case is pg-only.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { pgFirstRunStore } from "../src/projects/first-run";
import { deleteProjectData } from "../src/privacy/delete";
import { runFirstRunContract } from "./first-run-contract";

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const made: string[] = [];
const fresh = () => { const p = `pgtest-firstrun-${Math.random().toString(36).slice(2, 10)}`; made.push(p); return p; };
const T = (m: number) => new Date(Date.UTC(2026, 10, 19, 9, m));

if (pool) afterAll(async () => { for (const p of made) await deleteProjectData(pool, p); await pool.end(); });

runFirstRunContract("postgres", () => pool && { store: pgFirstRunStore(pool), project: fresh });

describe.skipIf(!pool)("first_runs store (pg)", () => {
  it("project deletion removes the row", async () => {
    const s = pgFirstRunStore(pool!);
    const p = fresh();
    await s.claim(p, T(0));
    await deleteProjectData(pool!, p);
    expect(await s.get(p)).toBeUndefined();
  });
});
