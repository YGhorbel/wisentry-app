import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { deleteProjectData, exportProjectData, projectHash } from "../src/privacy/delete";
import { PROJECT_TABLES } from "../src/privacy/tables";

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const rid = () => Math.random().toString(36).slice(2, 10);
const P = `smoke-del-${rid()}`, Q = `smoke-del-${rid()}`, U = `u-${rid()}`;

async function seed(project: string) {
  const q = (s: string, a: unknown[]) => pool!.query(s, a);
  await q("INSERT INTO app.projects (id, owner_user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [project, U]);
  await q("INSERT INTO app.spend_events (project_id, run_kind, run_id, kind, usd, at) VALUES ($1,'report','r1','paid',0.25,now())", [project]);
  await q("INSERT INTO app.project_limits (project_id, max_usd_month) VALUES ($1, 9)", [project]);
  await q("INSERT INTO app.vis_settings (project_id) VALUES ($1)", [project]);
  await q("INSERT INTO mastra.mastra_threads (id, \"resourceId\", title, \"createdAt\", \"updatedAt\") VALUES ($1,$2,'t',now(),now())", [`onb_${project}`, U]);
  await q("INSERT INTO mastra.mastra_messages (id, thread_id, content, role, type, \"createdAt\") VALUES ($1,$2,'synthetic idea text','user','text',now())", [`m-${rid()}`, `onb_${project}`]);
  await q("INSERT INTO mastra.mastra_workflow_snapshot (workflow_name, run_id, snapshot, \"createdAt\", \"updatedAt\") VALUES ('insightExplore',$1, $2::jsonb, now(), now())", [`run-${rid()}`, JSON.stringify({ status: "suspended", context: { input: { projectId: project } } })]);
}
const count = async (project: string) => {
  let n = 0;
  for (const t of PROJECT_TABLES) n += Number((await pool!.query(`SELECT count(*) AS n FROM app.${t} WHERE project_id = $1`, [project])).rows[0].n);
  n += Number((await pool!.query("SELECT count(*) AS n FROM app.projects WHERE id = $1", [project])).rows[0].n);
  n += Number((await pool!.query("SELECT count(*) AS n FROM mastra.mastra_messages WHERE thread_id = $1", [`onb_${project}`])).rows[0].n);
  n += Number((await pool!.query("SELECT count(*) AS n FROM mastra.mastra_threads WHERE id = $1", [`onb_${project}`])).rows[0].n);
  n += Number((await pool!.query("SELECT count(*) AS n FROM mastra.mastra_workflow_snapshot WHERE jsonb_path_exists(snapshot, '$.** ? (@.projectId == $p)', jsonb_build_object('p', $1::text))", [project])).rows[0].n);
  return n;
};

describe.skipIf(!pool)("project data deletion and export (needs DATABASE_URL and the migrated schema)", () => {
  it("export holds the project's rows and chat, none of another project", async () => {
    await seed(P); await seed(Q);
    const e = await exportProjectData(pool!, P, U);
    expect(e.tables.spend_events).toHaveLength(1);
    expect(e.tables.vis_settings).toHaveLength(1);
    expect(e.chat.map((m) => m.role)).toEqual(["user"]);
    expect(JSON.stringify(e)).not.toContain(Q);
  });
  it("delete leaves nothing for the project, leaves the other project untouched, and writes a receipt without the project id", async () => {
    const before = await count(Q);
    expect(before).toBeGreaterThan(0);
    expect(await count(P)).toBeGreaterThan(0);
    const r = await deleteProjectData(pool!, P);
    expect(await count(P)).toBe(0);
    expect(await count(Q)).toBe(before);
    expect(r.counts).toMatchObject({ spend_events: 1, vis_settings: 1, chat_messages: 1, chat_threads: 1, workflow_snapshots: 1, projects: 1 });
    const receipt = (await pool!.query("SELECT * FROM app.data_requests WHERE id = $1", [r.receiptId])).rows[0];
    expect(receipt.project_hash).toBe(projectHash(P));
    expect(JSON.stringify(receipt)).not.toContain(P);
    expect(receipt.done_at).toBeTruthy();
  });
  it("a project whose id differs only by a wildcard character is not touched", async () => {
    const A = `smoke-del-a_b-${rid()}`, B = `smoke-del-aXb-${rid()}`;
    await seed(A); await seed(B);
    await deleteProjectData(pool!, A);
    expect(await count(B)).toBeGreaterThan(0);
    await deleteProjectData(pool!, B);
  });
  afterAll(async () => {
    await deleteProjectData(pool!, Q);
    await pool!.query("DELETE FROM app.data_requests WHERE project_hash = ANY($1)", [[P, Q].map(projectHash)]);
    await pool!.end();
  });
});
