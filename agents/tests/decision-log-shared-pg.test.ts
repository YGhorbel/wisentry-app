// Founder chat step 2: the DecisionLogStore contract on the app.decision_log view in a real Postgres, fed through pgInboxStore and SQL
// inserts into app.reports, app.report_feedback and app.briefs. Needs DATABASE_URL and the migrated schema (npm run db:migrate, through
// 0039); without it, it is skipped. Every row uses a pgtest-declogc- project id and a 2001 time; the schema-only checks stay in decision-log-pg.test.ts.
import pg from "pg";
import { afterAll, beforeAll } from "vitest";
import { pgDecisionLogStore } from "../src/decisions/store-pg";
import { pgInboxStore } from "../src/inbox/store";
import { deleteProjectData } from "../src/privacy/delete";
import { runDecisionLogContract } from "./decision-log-contract";

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const PREFIX = "pgtest-declogc-";
let made = new Set<string>();
let reports = 0;
const clear = async () => {
  const r = await pool!.query<{ project_id: string }>(
    "SELECT project_id FROM app.inbox_items WHERE project_id LIKE $1 UNION SELECT project_id FROM app.briefs WHERE project_id LIKE $1 UNION SELECT project_id FROM app.reports WHERE project_id LIKE $1",
    [`${PREFIX}%`],
  );
  for (const p of new Set([...made, ...r.rows.map((x) => x.project_id)])) await deleteProjectData(pool!, p);
  made = new Set();
};
const mark = (p: string) => { made.add(p); return p; };

if (pool) { beforeAll(clear); afterAll(async () => { await clear(); await pool.end(); }); }

runDecisionLogContract("postgres", () => pool && {
  log: pgDecisionLogStore(pool),
  inbox: pgInboxStore(pool),
  feedback: async (row) => {
    const reportId = `rpt_${String(++reports).padStart(14, "0")}${Math.random().toString(36).slice(2, 8).padEnd(6, "0")}`;
    await pool.query("INSERT INTO app.reports (id, project_id, status, started_at, finished_at) VALUES ($1,$2,'done',$3,$3)", [reportId, mark(row.projectId), row.createdAt]);
    const r = await pool.query<{ id: string }>(
      "INSERT INTO app.report_feedback (report_id, project_id, section_id, value, reason, created_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id::text AS id",
      [reportId, row.projectId, row.sectionId, row.value, row.reason, row.createdAt],
    );
    return { id: r.rows[0]!.id, reportId };
  },
  brief: async (row) => {
    const r = await pool.query<{ id: string }>(
      "INSERT INTO app.briefs (project_id, version, content, created_by, created_at) VALUES ($1,$2,$3,$4,$5) RETURNING id::text AS id",
      [mark(row.projectId), row.version, JSON.stringify(row.content ?? {}), row.createdBy, row.createdAt],
    );
    return r.rows[0]!.id;
  },
  project: (tag) => mark(`${PREFIX}${tag}`),
  reset: clear,
});
