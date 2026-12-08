// C2 of ADR #179 (D1): the business class stored on each project, its change log and the run's pack ref. The contract runs on the memory store and
// on Postgres; the Postgres half needs DATABASE_URL and the migrated schema (npm run db:migrate, through 0041), else it is skipped. No network, no model.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { deleteProjectData, exportProjectData, projectHash } from "../src/privacy/delete";
import { PROJECT_TABLES } from "../src/privacy/tables";
import { memoryProjectStore, pgProjectStore, type ProjectStore } from "../src/projects/store";
import { BACKFILL_CLASS, CLASS_PACKS, PACK_REF_RE, packRef } from "../src/registry/classes";

const sql = readFileSync(new URL("../migrations/0041_project_class.sql", import.meta.url), "utf8");
const rid = () => Math.random().toString(36).slice(2, 10);
const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const created: string[] = [];
const fresh = () => { const p = `pgtest-class-${rid()}`; created.push(p); return p; };
const T = (m: number) => new Date(Date.UTC(2026, 10, 19, 9, m));

describe("migration 0041", () => {
  it("adds business_class to projects, nullable, checked against the known classes", () => {
    expect(sql).toMatch(/ALTER TABLE app\.projects ADD COLUMN IF NOT EXISTS business_class text NULL CHECK \(business_class IN \('b2c','b2b','b2b2c'\)\);/);
  });
  it("backfills existing projects to b2c and logs each one as a backfill", () => {
    expect(BACKFILL_CLASS).toBe("b2c");
    expect(sql).toMatch(/UPDATE app\.projects SET business_class = 'b2c' WHERE business_class IS NULL/);
    expect(sql).toMatch(/'backfill'/);
    expect(sql).toContain(`'b2c', 'backfill', ${CLASS_PACKS.b2c.version},`);
  });
  it("adds project_class_events with ids, enums, a version and a time only", () => {
    const body = sql.match(/CREATE TABLE IF NOT EXISTS app\.project_class_events \(([\s\S]*?)\n\);/)?.[1] ?? "";
    const cols = body.split("\n").map((l) => l.trim().match(/^([a-z_]+)\s+([a-z]+)/)).filter((m): m is RegExpMatchArray => !!m).map((m) => `${m[1]} ${m[2]}`);
    expect(cols).toEqual(["id bigserial", "project_id text", "from_class text", "to_class text", "source text", "pack_version integer", "at timestamptz"]);
    expect(body).toMatch(/source\s+text NOT NULL CHECK \(source IN \('backfill','founder_confirmed','founder_changed'\)\)/);
  });
  it("lists project_class_events in the project tables so delete and export cover it", () => {
    expect(PROJECT_TABLES).toContain("project_class_events");
  });
  it("adds a nullable runs.pack_ref whose check matches packRef", () => {
    expect(sql).toMatch(/ALTER TABLE app\.runs ADD COLUMN IF NOT EXISTS pack_ref text NULL CHECK \(pack_ref ~ '\^\(b2c\|b2b\|b2b2c\)@\[1-9\]\[0-9\]\{0,5\}\$'\);/);
    expect(sql).toContain(`'${PACK_REF_RE.source}'`);
  });
});

describe("migration 0042", () => {
  const sql42 = readFileSync(new URL("../migrations/0042_brief_rerun.sql", import.meta.url), "utf8");
  it("adds a nullable brief_rerun_from to projects: a Brief version number, no text", () => {
    expect(sql42).toMatch(/ALTER TABLE app\.projects ADD COLUMN IF NOT EXISTS brief_rerun_from integer NULL CHECK \(brief_rerun_from >= 0\);/);
  });
});

describe("packRef", () => {
  it("names the class and its shipped pack version", () => {
    expect(packRef("b2c")).toBe(`b2c@${CLASS_PACKS.b2c.version}`);
    expect(packRef("b2b2c")).toMatch(PACK_REF_RE);
  });
  it("refuses an unknown class without echoing it", () => {
    expect(() => packRef("enterprise" as never)).toThrow("unknown business class");
  });
});

function contract(name: string, make: () => ProjectStore) {
  describe(name, () => {
    it("a project created after 0041 has no class yet, and an unknown project has none", async () => {
      const s = make(), p = fresh();
      expect(await s.businessClass(p)).toBeNull();
      await s.claim(p, "u1");
      expect(await s.businessClass(p)).toBeNull();
      expect(await s.classEvents(p)).toEqual([]);
    });
    it("the first set confirms the class and writes one event", async () => {
      const s = make(), p = fresh();
      await s.claim(p, "u1");
      expect(await s.setClass(p, "b2b", T(0))).toEqual({ from: null, to: "b2b" });
      expect(await s.businessClass(p)).toBe("b2b");
      expect(await s.classEvents(p)).toEqual([{ from: null, to: "b2b", source: "founder_confirmed", packVersion: CLASS_PACKS.b2b.version, at: T(0) }]);
    });
    it("a later set changes the one class and writes one more event each time", async () => {
      const s = make(), p = fresh();
      await s.claim(p, "u1");
      await s.setClass(p, "b2c", T(0));
      expect(await s.setClass(p, "b2b2c", T(1))).toEqual({ from: "b2c", to: "b2b2c" });
      expect(await s.setClass(p, "b2b2c", T(2))).toEqual({ from: "b2b2c", to: "b2b2c" });
      expect(await s.businessClass(p)).toBe("b2b2c");
      const ev = await s.classEvents(p);
      expect(ev.map((e) => [e.from, e.to, e.source])).toEqual([
        [null, "b2c", "founder_confirmed"], ["b2c", "b2b2c", "founder_changed"], ["b2b2c", "b2b2c", "founder_changed"],
      ]);
      expect(ev.map((e) => e.at)).toEqual([T(0), T(1), T(2)]);
    });
    it("an unknown project is refused, creates nothing and logs nothing", async () => {
      const s = make(), p = fresh();
      expect(await s.setClass(p, "b2b", T(0))).toBeNull();
      expect(await s.owner(p)).toBeUndefined();
      expect(await s.classEvents(p)).toEqual([]);
    });
    it("an unknown class throws without echoing the value and changes nothing", async () => {
      const s = make(), p = fresh();
      await s.claim(p, "u1");
      await s.setClass(p, "b2c", T(0));
      for (const bad of ["enterprise", null, "", "B2C"]) {
        const err = await s.setClass(p, bad as never, T(1)).then(() => null, (e: Error) => e);
        expect(err?.message).toBe("unknown business class");
      }
      expect(await s.businessClass(p)).toBe("b2c");
      expect(await s.classEvents(p)).toHaveLength(1);
    });
    it("C4: a backfill sets the backfill class on a project with none and logs it as a backfill", async () => {
      const s = make(), p = fresh();
      await s.claim(p, "u1");
      expect(await s.backfillClass(p, T(0))).toBe(BACKFILL_CLASS);
      expect(await s.businessClass(p)).toBe(BACKFILL_CLASS);
      expect(await s.classEvents(p)).toEqual([{ from: null, to: BACKFILL_CLASS, source: "backfill", packVersion: CLASS_PACKS[BACKFILL_CLASS].version, at: T(0) }]);
    });
    it("C4: a backfill never overrides a class the founder set, and logs nothing then", async () => {
      const s = make(), p = fresh();
      await s.claim(p, "u1");
      await s.setClass(p, "b2b", T(0));
      expect(await s.backfillClass(p, T(1))).toBe("b2b");
      expect(await s.businessClass(p)).toBe("b2b");
      expect(await s.classEvents(p)).toHaveLength(1);
    });
    it("C4: a second backfill is a no-op, and an unknown project gets null and no row", async () => {
      const s = make(), p = fresh(), q = fresh();
      await s.claim(p, "u1");
      await s.backfillClass(p, T(0));
      expect(await s.backfillClass(p, T(1))).toBe(BACKFILL_CLASS);
      expect(await s.classEvents(p)).toHaveLength(1);
      expect(await s.backfillClass(q, T(0))).toBeNull();
      expect(await s.owner(q)).toBeUndefined();
      expect(await s.classEvents(q)).toEqual([]);
    });
    it("C5: a change can mark the Brief for a re-run, with the Brief version it was on; a set without it keeps the mark", async () => {
      const s = make(), p = fresh();
      await s.claim(p, "u1");
      expect(await s.briefRerunFrom(p)).toBeNull();
      await s.setClass(p, "b2c", T(0));
      expect(await s.briefRerunFrom(p)).toBeNull();
      await s.setClass(p, "b2b", T(1), { briefRerunFrom: 3 });
      expect(await s.briefRerunFrom(p)).toBe(3);
      await s.setClass(p, "b2b", T(2));
      expect(await s.briefRerunFrom(p)).toBe(3);
      expect(await s.briefRerunFrom(fresh())).toBeNull();
      await expect(s.setClass(p, "b2c", T(3), { briefRerunFrom: -1 })).rejects.toThrow("bad brief version");
      expect(await s.businessClass(p)).toBe("b2b");
    });
    it("keeps projects apart", async () => {
      const s = make(), a = fresh(), b = fresh();
      await s.claim(a, "u1"); await s.claim(b, "u1");
      await s.setClass(a, "b2b", T(0));
      expect(await s.businessClass(b)).toBeNull();
      expect(await s.classEvents(b)).toEqual([]);
    });
  });
}

contract("project class (memory)", memoryProjectStore);

describe.skipIf(!pool)("postgres project class (needs DATABASE_URL and the migrated schema)", () => {
  contract("project class (postgres)", () => pgProjectStore(pool!));

  describe("postgres-only behaviour", () => {
    it("the schema refuses an unknown class, source or pack ref", async () => {
      const p = fresh(), s = pgProjectStore(pool!);
      await s.claim(p, "u1");
      await expect(pool!.query("UPDATE app.projects SET business_class = 'enterprise' WHERE id = $1", [p])).rejects.toThrow(/business_class/);
      await expect(pool!.query("INSERT INTO app.project_class_events (project_id, to_class, source, pack_version, at) VALUES ($1,'b2c','model',1,now())", [p])).rejects.toThrow(/source/);
      const run = `run-${rid()}`;
      await pool!.query("INSERT INTO app.runs (run_id, project_id, workflow_id, run_kind, trigger, status, started_at, finished_at) VALUES ($1,$2,'w','listener','dev','success',now(),now())", [run, p]);
      await expect(pool!.query("UPDATE app.runs SET pack_ref = 'b2c' WHERE run_id = $1", [run])).rejects.toThrow(/pack_ref/);
      await expect(pool!.query("UPDATE app.runs SET pack_ref = 'enterprise@1' WHERE run_id = $1", [run])).rejects.toThrow(/pack_ref/);
      await pool!.query("UPDATE app.runs SET pack_ref = $2 WHERE run_id = $1", [run, packRef("b2b")]);
      expect((await pool!.query("SELECT pack_ref FROM app.runs WHERE run_id = $1", [run])).rows[0].pack_ref).toBe(packRef("b2b"));
    });
    it("export holds the project's class events and delete removes them, leaving another project alone", async () => {
      const a = fresh(), b = fresh(), s = pgProjectStore(pool!);
      for (const p of [a, b]) { await s.claim(p, "u-class"); await s.setClass(p, "b2b", T(0)); }
      const e = await exportProjectData(pool!, a, "u-class");
      expect(e.tables.project_class_events).toHaveLength(1);
      expect(JSON.stringify(e)).not.toContain(b);
      const r = await deleteProjectData(pool!, a);
      expect(r.counts).toMatchObject({ project_class_events: 1, projects: 1 });
      expect(await s.classEvents(a)).toEqual([]);
      expect(await s.classEvents(b)).toHaveLength(1);
    });
  });

  afterAll(async () => {
    for (const p of created) await deleteProjectData(pool!, p).catch(() => {});
    await pool!.query("DELETE FROM app.data_requests WHERE project_hash = ANY($1)", [created.map(projectHash)]);
    await pool!.end();
  });
});
