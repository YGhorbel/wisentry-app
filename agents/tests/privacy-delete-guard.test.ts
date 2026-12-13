import type pg from "pg";
import { describe, expect, it } from "vitest";
import { RunInProgress, deleteProjectData } from "../src/privacy/delete";

/** A fake pool with no database: the guard query on `runningTable` finds a running row, every other query finds none. */
function fakePool(runningTable: string | undefined, owner?: string) {
  const sql: string[] = [];
  const args: unknown[][] = [];
  const client = {
    query: async (s: string, a?: unknown[]) => {
      sql.push(s); args.push(a ?? []);
      if (s.startsWith("SELECT 1 FROM app.")) return { rowCount: runningTable && s.startsWith(`SELECT 1 FROM app.${runningTable} `) && a?.[1] === "running" ? 1 : 0, rows: [] };
      if (s.startsWith("INSERT INTO app.data_requests")) return { rowCount: 1, rows: [{ id: 7 }] };
      if (s.startsWith("SELECT owner_user_id FROM app.projects")) return owner ? { rowCount: 1, rows: [{ owner_user_id: owner }] } : { rowCount: 0, rows: [] };
      if (owner && s.startsWith("DELETE FROM app.login_tokens")) return { rowCount: 2, rows: [] };
      if (owner && s.startsWith("DELETE FROM app.users")) return { rowCount: 1, rows: [] };
      return { rowCount: 0, rows: [] };
    },
    release: () => {},
  };
  const pool = { connect: async () => client, query: async () => ({ rowCount: 0, rows: [] }) } as unknown as pg.Pool;
  return { pool, sql, args };
}

describe("project delete guard (fake pool, no database)", () => {
  it("refuses while an app.runs row for the project is running, and deletes nothing", async () => {
    const { pool, sql } = fakePool("runs");
    await expect(deleteProjectData(pool, "p1")).rejects.toBeInstanceOf(RunInProgress);
    expect(sql.some((s) => s.startsWith("SELECT 1 FROM app.runs WHERE project_id = $1 AND status = $2"))).toBe(true);
    expect(sql.some((s) => s.startsWith("DELETE"))).toBe(false);
    expect(sql).toContain("ROLLBACK");
  });

  it("goes ahead when no run is running", async () => {
    const { pool, sql } = fakePool(undefined);
    const r = await deleteProjectData(pool, "p1");
    expect(r.receiptId).toBe(7);
    expect(sql).toContain("COMMIT");
  });

  it("also removes the owner's sign-in rows (app.login_tokens, then app.users) inside the transaction, once the project row is gone (D3b)", async () => {
    const { pool, sql, args } = fakePool(undefined, "u_AAAAAAAAAAAAAAAAAAAAAA");
    const r = await deleteProjectData(pool, "proj-u_AAAAAAAAAAAAAAAAAAAAAA");
    const at = (prefix: string) => sql.findIndex((s) => s.startsWith(prefix));
    const project = at("DELETE FROM app.projects"), tokens = at("DELETE FROM app.login_tokens"), users = at("DELETE FROM app.users"), commit = sql.indexOf("COMMIT");
    expect(at("SELECT owner_user_id FROM app.projects")).toBeGreaterThan(-1);
    expect(at("SELECT owner_user_id FROM app.projects")).toBeLessThan(project);
    expect(project).toBeLessThan(tokens); expect(tokens).toBeLessThan(users); expect(users).toBeLessThan(commit);
    expect(args[tokens]).toEqual(["u_AAAAAAAAAAAAAAAAAAAAAA"]); expect(args[users]).toEqual(["u_AAAAAAAAAAAAAAAAAAAAAA"]);
    expect(r.counts).toMatchObject({ login_tokens: 2, users: 1 });
  });

  it("touches no sign-in rows when the project has no row (nothing to own it)", async () => {
    const { pool, sql } = fakePool(undefined);
    const r = await deleteProjectData(pool, "p1");
    expect(sql.some((s) => s.startsWith("DELETE FROM app.login_tokens") || s.startsWith("DELETE FROM app.users"))).toBe(false);
    expect(r.counts).toMatchObject({ login_tokens: 0, users: 0 });
  });
});
