import { describe, expect, it } from "vitest";
import { LINKUP_RUN_KINDS, main, pgLinkupReader, type Queryable } from "../scripts/linkup-count";

const NOW = new Date("2026-11-19T12:00:00Z");

function fakePool(rows: unknown[] | Error) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const pool: Queryable = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (rows instanceof Error) throw rows;
      return { rows };
    },
  };
  return { pool, calls };
}

function run(argv: string[], rows: unknown[] | Error = [], env: Record<string, string | undefined> = { DATABASE_URL: "postgresql://x" }) {
  const out: string[] = [];
  const err: string[] = [];
  const opened: string[] = [];
  let closed = 0;
  const fake = fakePool(rows);
  const code = main(argv, env, {
    openReader: (url) => { opened.push(url); return { reader: pgLinkupReader(fake.pool), close: async () => { closed++; } }; },
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    now: () => NOW,
  });
  return { code, out, err, opened, calls: fake.calls, closed: () => closed };
}

describe("linkup-count (H34a)", () => {
  it("counts the paid calls of the last 7 days by run kind and prints a total", async () => {
    const r = run([], [
      { run_kind: "enrich", calls: "3", usd: "0.015" },
      { run_kind: "listener", calls: 12, usd: 0.06 },
    ]);
    expect(await r.code).toBe(0);
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]!.params).toEqual([new Date("2026-11-12T12:00:00Z"), [...LINKUP_RUN_KINDS]]);
    expect(r.out).toEqual([
      "linkup paid calls, last 7 days (since 2026-11-12T12:00:00.000Z)",
      "run_kind=enrich calls=3 usd=0.015000",
      "run_kind=listener calls=12 usd=0.060000",
      "total calls=15 usd=0.075000",
    ]);
    expect(r.closed()).toBe(1);
  });

  it("reads only paid events of the Linkup run kinds, read only, named columns", async () => {
    const r = run([]);
    await r.code;
    const sql = r.calls[0]!.sql;
    expect(sql).toMatch(/^SELECT /);
    expect(sql).toContain("FROM app.spend_events");
    expect(sql).toContain("kind = 'paid'");
    expect(sql).toContain("run_kind = ANY($2)");
    expect(sql).toContain("at >= $1");
    expect(sql).not.toMatch(/\*|INSERT|UPDATE|DELETE|project_id/i);
    expect([...LINKUP_RUN_KINDS]).toEqual(["enrich", "listener", "report"]);
  });

  it("prints a zero total when nothing was spent", async () => {
    const r = run(["--days", "1"]);
    expect(await r.code).toBe(0);
    expect(r.out).toEqual(["linkup paid calls, last 1 days (since 2026-11-18T12:00:00.000Z)", "total calls=0 usd=0.000000"]);
  });

  it("exits 2 on bad args and opens nothing", async () => {
    for (const argv of [["--days", "0"], ["--days", "32"], ["--days", "x"], ["--project", "p"], ["extra"]]) {
      const r = run(argv);
      expect(await r.code).toBe(2);
      expect(r.opened).toEqual([]);
      expect(r.err[0]).toContain("usage");
    }
  });

  it("exits 2 without DATABASE_URL and opens nothing", async () => {
    const r = run([], [], {});
    expect(await r.code).toBe(2);
    expect(r.opened).toEqual([]);
    expect(r.err).toEqual(["DATABASE_URL is required"]);
  });

  it("exits 1 when the read fails or a row has the wrong shape, prints no error text, and closes", async () => {
    for (const rows of [new Error("connect ECONNREFUSED secret-host"), [{ run_kind: "listener", calls: "many" }]]) {
      const r = run([], rows);
      expect(await r.code).toBe(1);
      expect(r.err.join("\n")).not.toContain("secret-host");
      expect(r.err[0]).toContain("linkup-count: failed");
      expect(r.closed()).toBe(1);
    }
  });
});
