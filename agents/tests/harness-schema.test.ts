// H1 (ADR #158 D1): app.runs and app.run_steps hold ids, enums, numbers and times only, never page text, model output, emails or idea text.
// The first half reads migration 0035; the second asks Postgres (information_schema) and needs DATABASE_URL and the migrated schema, else it is skipped.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { deleteProjectData, exportProjectData } from "../src/privacy/delete";
import { PROJECT_TABLES } from "../src/privacy/tables";
import { pgProjectStore } from "../src/projects/store";
import { pgRunStore } from "../src/harness/store-pg";

const sql = readFileSync(new URL("../migrations/0035_runs.sql", import.meta.url), "utf8");
/** The only text or jsonb columns D1 allows: ids and enums (counts is a map of ids to numbers). */
const TEXT_COLUMNS: Record<string, string[]> = {
  runs: ["run_id", "project_id", "workflow_id", "run_kind", "trigger", "parent_run_id", "module_run_id", "status", "stop_reason", "counts"],
  run_steps: ["run_id", "project_id", "step_id", "status", "error_code"],
};
const ALL_COLUMNS: Record<string, string[]> = {
  runs: [...TEXT_COLUMNS.runs!, "quote_usd", "ceiling_usd", "attempt", "started_at", "finished_at"],
  run_steps: [...TEXT_COLUMNS.run_steps!, "attempt", "started_at", "ended_at"],
};
/**
 * Columns later migrations add: 0038 (H19) adds the progress time the abandon sweep reads, a timestamp and no text; 0041 (C2 of #179) adds
 * pack_ref, the class and pack version a run ran under (an id like `b2b@1`, held to that pattern by a CHECK).
 */
const sql0038 = readFileSync(new URL("../migrations/0038_runs_heartbeat.sql", import.meta.url), "utf8");
const LATER_COLUMNS: Record<string, string[]> = { runs: ["heartbeat_at", "pack_ref"], run_steps: [] };
const LATER_TEXT_COLUMNS: Record<string, string[]> = { runs: ["pack_ref"], run_steps: [] };
const LIVE_COLUMNS = (t: string) => [...ALL_COLUMNS[t]!, ...LATER_COLUMNS[t]!];
const LIVE_TEXT_COLUMNS = (t: string) => [...TEXT_COLUMNS[t]!, ...LATER_TEXT_COLUMNS[t]!];
const columnsOf = (table: string) => {
  const body = sql.match(new RegExp(`CREATE TABLE IF NOT EXISTS app\\.${table} \\(([\\s\\S]*?)\\n\\);`))?.[1] ?? "";
  return body.split("\n").map((l) => l.trim().match(/^([a-z_]+)\s+([a-z]+)/)).filter((m): m is RegExpMatchArray => !!m && m[1] !== "primary")
    .map((m) => ({ name: m[1]!, type: m[2]! }));
};

describe("migration 0035 keeps run records free of text", () => {
  for (const t of ["runs", "run_steps"]) {
    it(`app.${t} has exactly the D1 columns`, () => { expect(columnsOf(t).map((c) => c.name).sort()).toEqual([...ALL_COLUMNS[t]!].sort()); });
    it(`app.${t} has no text or jsonb column beyond the D1 ids and enums`, () => {
      const texty = columnsOf(t).filter((c) => /^(text|varchar|character|jsonb|json)$/.test(c.type)).map((c) => c.name);
      expect(texty.sort()).toEqual([...TEXT_COLUMNS[t]!].sort());
    });
  }
  it("adds spend_events.wf_run_id as a nullable column with a partial index, and the run_costs view", () => {
    expect(sql).toMatch(/ALTER TABLE app\.spend_events ADD COLUMN IF NOT EXISTS wf_run_id text NULL/);
    expect(sql).toMatch(/CREATE INDEX IF NOT EXISTS spend_events_wf_run_idx ON app\.spend_events \(wf_run_id\) WHERE wf_run_id IS NOT NULL/);
    expect(sql).toMatch(/CREATE OR REPLACE VIEW app\.run_costs AS/);
  });
  it("0038 only adds app.runs.heartbeat_at, a nullable timestamptz", () => {
    const stmts = sql0038.split("\n").filter((l) => l.trim() && !l.startsWith("--"));
    expect(stmts).toEqual(["ALTER TABLE app.runs ADD COLUMN IF NOT EXISTS heartbeat_at timestamptz NULL;"]);
  });
  it("states the 30 day run_steps retention and that no cron job runs it", () => {
    expect(sql).toMatch(/run_steps.*kept 30 days/i);
  });
  it("both tables are in the project table list, steps before the runs they point at", () => {
    expect(PROJECT_TABLES.indexOf("run_steps" as never)).toBeGreaterThanOrEqual(0);
    expect(PROJECT_TABLES.indexOf("run_steps" as never)).toBeLessThan(PROJECT_TABLES.indexOf("runs" as never));
  });
});

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const rid = () => Math.random().toString(36).slice(2, 10);
const made: string[] = [];

describe.skipIf(!pool)("run tables in Postgres (needs DATABASE_URL and the migrated schema)", () => {
  it("information_schema lists no text or json column beyond the D1 ids and enums", async () => {
    const r = await pool!.query("SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'app' AND table_name IN ('runs','run_steps')");
    for (const t of ["runs", "run_steps"]) {
      const rows = r.rows.filter((x) => x.table_name === t);
      expect(rows.map((x) => x.column_name).sort()).toEqual(LIVE_COLUMNS(t).sort());
      expect(rows.filter((x) => /text|char|json/.test(x.data_type)).map((x) => x.column_name).sort()).toEqual(LIVE_TEXT_COLUMNS(t).sort());
    }
  });
  it("spend_events.wf_run_id is nullable text and indexed; run_costs has the D1 columns", async () => {
    const c = await pool!.query("SELECT data_type, is_nullable FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'spend_events' AND column_name = 'wf_run_id'");
    expect(c.rows).toEqual([{ data_type: "text", is_nullable: "YES" }]);
    expect((await pool!.query("SELECT 1 FROM pg_indexes WHERE schemaname = 'app' AND indexname = 'spend_events_wf_run_idx'")).rowCount).toBe(1);
    const v = await pool!.query("SELECT column_name FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'run_costs'");
    expect(v.rows.map((x) => x.column_name).sort()).toEqual(["input_tokens", "model_calls", "output_tokens", "pages", "paid_calls", "project_id", "run_id", "usd"]);
  });
  it("the database itself refuses a message in stop_reason or error_code, and an unknown status", async () => {
    const p = `pgtest-runschema-${rid()}`, id = `run-${rid()}`;
    made.push(p);
    await pool!.query("INSERT INTO app.runs (run_id, project_id, workflow_id, run_kind, trigger, status, started_at) VALUES ($1,$2,'w','listener','dev','running',now())", [id, p]);
    await expect(pool!.query("UPDATE app.runs SET stop_reason = 'Cannot read x' WHERE run_id = $1", [id])).rejects.toThrow();
    await expect(pool!.query("UPDATE app.runs SET status = 'done' WHERE run_id = $1", [id])).rejects.toThrow();
    await expect(pool!.query("INSERT INTO app.run_steps (run_id, project_id, step_id, status, error_code) VALUES ($1,$2,'s','failed','fetch failed: https://a.example')", [id, p])).rejects.toThrow();
    await expect(pool!.query("INSERT INTO app.run_steps (run_id, project_id, step_id, status) VALUES ($1,$2,'s','done')", [id, p])).rejects.toThrow();
  });

  describe("project delete and export", () => {
    const U = `u-${rid()}`;
    async function seed(p: string) {
      made.push(p);
      await pgProjectStore(pool!).claim(p, U);
      const s = pgRunStore(pool!), runId = `run-${p}`;
      await s.start({ runId, projectId: p, workflowId: "listenerRun", runKind: "listener", trigger: "dev", startedAt: new Date() });
      await s.putSteps(p, runId, [{ stepId: "plan", attempt: 1, status: "success" }]);
      await s.finish(p, runId, { status: "success", finishedAt: new Date() }); // a running row would block the delete (H2 guard)
      await pool!.query("INSERT INTO app.spend_events (project_id, run_kind, run_id, kind, usd, at, wf_run_id) VALUES ($1,'listener','hold-1','model',0.1,now(),$2)", [p, runId]);
      return runId;
    }
    const n = async (t: string, p: string) => Number((await pool!.query(`SELECT count(*) AS n FROM app.${t} WHERE project_id = $1`, [p])).rows[0].n);

    it("export holds the project's runs and steps and nothing of another project", async () => {
      const a = `pgtest-runpriv-a-${rid()}`, b = `pgtest-runpriv-b-${rid()}`;
      await seed(a); await seed(b);
      const e = await exportProjectData(pool!, a, U);
      expect(e.tables.runs).toHaveLength(1);
      expect(e.tables.run_steps).toHaveLength(1);
      expect(JSON.stringify(e)).not.toContain(b);
    });
    it("delete removes the project's runs and steps, untags its spend from the run, and leaves another project alone", async () => {
      const a = `pgtest-runpriv-a-${rid()}`, b = `pgtest-runpriv-b-${rid()}`;
      const runA = await seed(a); await seed(b);
      const r = await deleteProjectData(pool!, a);
      expect(r.counts).toMatchObject({ runs: 1, run_steps: 1 });
      expect([await n("runs", a), await n("run_steps", a)]).toEqual([0, 0]);
      expect([await n("runs", b), await n("run_steps", b)]).toEqual([1, 1]);
      expect((await pool!.query("SELECT 1 FROM app.spend_events WHERE wf_run_id = $1", [runA])).rowCount).toBe(0);
      expect((await pool!.query("SELECT 1 FROM app.run_costs WHERE run_id = $1", [runA])).rowCount).toBe(0);
      expect(await pgRunStore(pool!).cost(b, `run-${b}`)).toMatchObject({ usd: 0.1, modelCalls: 1 });
    });
  });

  afterAll(async () => {
    // A running row blocks the project delete (H2 guard): end the CHECK test's row first.
    await pool!.query("UPDATE app.runs SET status = 'abandoned', finished_at = now() WHERE project_id = ANY($1) AND status = 'running'", [made]);
    for (const p of made) await deleteProjectData(pool!, p);
    await pool!.end();
  });
});
