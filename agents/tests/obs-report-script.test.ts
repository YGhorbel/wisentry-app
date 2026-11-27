import { describe, expect, it } from "vitest";
import { main, pgObsReader } from "../scripts/obs-report";
import type { ObsReader, ObsRows } from "../src/obs/summary";

const NOW = new Date("2026-11-18T12:00:00Z");
const CANARY = "CANARY-91ab step input text";
const EMAIL = "someone@example.com";
const T = new Date("2026-11-17T10:00:00Z").getTime();

const ROWS: ObsRows = {
  runs: [{ runId: "run-1", runKind: "brief", status: "success", startedAt: new Date(T) }],
  steps: [
    { runId: "run-1", stepId: "fetch", attempt: 1, status: "success", startedAt: new Date(T), endedAt: new Date(T + 1200) },
    { runId: "run-1", stepId: "write", attempt: 1, status: "success", startedAt: new Date(T + 1200), endedAt: new Date(T + 1500) },
  ],
  costs: [{ runId: "run-1", usd: 0.0042 }],
};

function run(argv: string[], env: Record<string, string | undefined> = { DATABASE_URL: "postgresql://x" }, reader?: ObsReader) {
  const out: string[] = [];
  const err: string[] = [];
  const opened: string[] = [];
  const reads: { since: Date; projectId?: string }[] = [];
  let closed = 0;
  const code = main(argv, env, {
    openReader: (url) => {
      opened.push(url);
      return { reader: reader ?? { read: async (o) => { reads.push(o); return ROWS; } }, close: async () => { closed++; } };
    },
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    now: () => NOW,
  });
  return { code, out, err, opened, reads, closed: () => closed };
}

describe("obs-report main", () => {
  it("reads the last 7 days and prints the summary", async () => {
    const r = run([]);
    expect(await r.code).toBe(0);
    expect(r.reads).toEqual([{ since: new Date("2026-11-11T12:00:00Z") }]);
    expect(r.out.join("\n")).toContain("kind=brief runs=1 timed=1 failed=0 open=0 p50_ms=1500 p95_ms=1500 cost_usd=0.004200 cost_runs=1");
    expect(r.out.join("\n")).toContain("run=run-1 kind=brief status=success steps=2 total_ms=1500 slowest=fetch:1200 errors=-");
    expect(r.closed()).toBe(1);
  });
  it("passes --days and --project to the reader and never prints the project id", async () => {
    const r = run(["--days", "3", "--project", "proj-secret-42", "--limit", "1"]);
    expect(await r.code).toBe(0);
    expect(r.reads).toEqual([{ since: new Date("2026-11-15T12:00:00Z"), projectId: "proj-secret-42" }]);
    expect(r.out.join("\n")).not.toContain("proj-secret-42");
    expect(r.out[0]).toContain("days=3");
  });
  it("exits 2 on bad args and opens nothing", async () => {
    for (const argv of [["--days", "0"], ["--days", "31"], ["--limit", "x"], ["--project", "has space"], ["--what"]]) {
      const r = run(argv);
      expect(await r.code).toBe(2);
      expect(r.opened).toEqual([]);
    }
  });
  it("exits 2 without DATABASE_URL and opens nothing", async () => {
    const r = run([], {});
    expect(await r.code).toBe(2);
    expect(r.opened).toEqual([]);
    expect(r.err.join("\n")).toContain("DATABASE_URL is required");
  });
  it("exits 1 on a read failure with a fixed line, never the error message, and closes the reader", async () => {
    const r = run([], { DATABASE_URL: "postgresql://user:pw@host/db" }, { read: async () => { throw new Error(`boom ${CANARY} ${EMAIL} postgresql://user:pw@host/db`); } });
    expect(await r.code).toBe(1);
    expect(r.closed()).toBe(1);
    const text = [...r.out, ...r.err].join("\n");
    expect(text).toContain("obs-report: failed");
    for (const bad of ["CANARY", EMAIL, "pw@host", "boom"]) expect(text).not.toContain(bad);
  });
});

type Q = { sql: string; params: unknown[] };
function fakePool(rows: Record<string, Record<string, unknown>[]>) {
  const queries: Q[] = [];
  return {
    queries,
    pool: {
      query: async (sql: string, params: unknown[]) => {
        queries.push({ sql, params });
        const key = sql.includes("app.run_steps") ? "steps" : sql.includes("app.run_costs") ? "costs" : "runs";
        return { rows: rows[key] ?? [] };
      },
    },
  };
}

describe("pgObsReader", () => {
  const started = new Date(T);
  const planted = {
    runs: [{ run_id: "run-1", run_kind: "brief", status: "success", started_at: started, project_id: "p1", counts: { note: CANARY }, stop_reason: CANARY }],
    steps: [{ run_id: "run-1", step_id: "fetch", attempt: 1, status: "success", started_at: started, ended_at: new Date(T + 900), error_code: null, input: CANARY, output: { email: EMAIL, text: CANARY } }],
    costs: [{ run_id: "run-1", usd: "0.012500", project_id: "p1", prompt: CANARY }],
  };

  it("selects named columns only, scoped by window and project", async () => {
    const f = fakePool(planted);
    await pgObsReader(f.pool).read({ since: started, projectId: "p1" });
    expect(f.queries).toHaveLength(3);
    for (const q of f.queries) {
      expect(q.sql).not.toMatch(/\*/);
      expect(q.sql).toMatch(/started_at >= \$1/);
      expect(q.params.slice(0, 2)).toEqual([started, "p1"]);
    }
    expect(f.queries.some((q) => /input|output|payload|stop_reason|counts/.test(q.sql))).toBe(false);
  });
  it("maps rows to the summary shape and drops every other field", async () => {
    const rows = await pgObsReader(fakePool(planted).pool).read({ since: started });
    expect(rows).toEqual({
      runs: [{ runId: "run-1", runKind: "brief", status: "success", startedAt: started }],
      steps: [{ runId: "run-1", stepId: "fetch", attempt: 1, status: "success", startedAt: started, endedAt: new Date(T + 900) }],
      costs: [{ runId: "run-1", usd: 0.0125 }],
    });
    expect(JSON.stringify(rows)).not.toContain("CANARY");
  });
  it("prints no planted step input or output end to end", async () => {
    const f = fakePool(planted);
    const r = run([], { DATABASE_URL: "postgresql://x" }, pgObsReader(f.pool));
    expect(await r.code).toBe(0);
    const text = [...r.out, ...r.err].join("\n");
    expect(text).toContain("slowest=fetch:900");
    for (const bad of ["CANARY", EMAIL, "example.com", "p1"]) expect(text).not.toContain(bad);
  });
});
