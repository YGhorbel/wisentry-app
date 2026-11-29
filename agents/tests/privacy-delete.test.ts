import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { pgRunStore } from "../src/harness/store-pg";
import { RunInProgress, deleteProjectData, exportProjectData, projectHash } from "../src/privacy/delete";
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
  it("keeps the spend record under an erased id, so the month's overall total does not drop", async () => {
    const D = `smoke-del-${rid()}`;
    await seed(D);
    const total = async () => Number((await pool!.query("SELECT coalesce(sum(usd),0) AS s FROM app.spend_events")).rows[0].s);
    const before = await total();
    await deleteProjectData(pool!, D);
    expect(await total()).toBeCloseTo(before, 6);
    expect(Number((await pool!.query("SELECT count(*) AS n FROM app.spend_events WHERE project_id = $1", [D])).rows[0].n)).toBe(0);
    expect(Number((await pool!.query("SELECT count(*) AS n FROM app.spend_events WHERE project_id = $1", [`erased:${projectHash(D)}`])).rows[0].n)).toBeGreaterThan(0);
    await expect(pool!.query("UPDATE app.spend_events SET usd = 0 WHERE project_id = $1", [`erased:${projectHash(D)}`])).rejects.toThrow(/append-only/); // still not editable
  });
  it("refuses to delete while a run is still working for the project", async () => {
    const R = `smoke-del-${rid()}`;
    await seed(R);
    await pool!.query("INSERT INTO app.reports (id, project_id, status, brief_version_id, insight_run_ids, started_at) VALUES ($1,$2,'running',NULL,'{}',now())", [`rpt_${rid()}${rid()}abcdefghijkl`.slice(0, 24), R]).catch(async () => { /* column names differ: fall back to a listener run */ });
    const has = Number((await pool!.query("SELECT count(*) AS n FROM app.reports WHERE project_id = $1 AND status = 'running'", [R])).rows[0].n);
    if (!has) await pool!.query("INSERT INTO app.listener_runs (id, project_id, run_key, status, started_at, attempt, lease_until, window_from, window_to) VALUES ($1,$2,$3,'running',now(),1,now(),now(),now())", [`lrun_${rid()}${rid()}abcdefghijkl`.slice(0, 25), R, rid()]).catch(() => {});
    await expect(deleteProjectData(pool!, R)).rejects.toBeInstanceOf(RunInProgress);
    expect(await count(R)).toBeGreaterThan(0); // nothing was deleted
    await pool!.query("UPDATE app.reports SET status = 'failed' WHERE project_id = $1", [R]).catch(() => {});
    await pool!.query("UPDATE app.listener_runs SET status = 'failed' WHERE project_id = $1", [R]).catch(() => {});
    await deleteProjectData(pool!, R);
  });
  it("refuses to delete while an app.runs row is running for the project (H2)", async () => {
    const R = `smoke-del-${rid()}`, run = `wf-${rid()}`;
    await seed(R);
    await pgRunStore(pool!).start({ runId: run, projectId: R, workflowId: "listenerRun", runKind: "listener", trigger: "schedule", startedAt: new Date() });
    await expect(deleteProjectData(pool!, R)).rejects.toBeInstanceOf(RunInProgress);
    expect(await count(R)).toBeGreaterThan(0);
    await pgRunStore(pool!).finish(R, run, { status: "success", finishedAt: new Date() });
    await deleteProjectData(pool!, R);
    expect(await count(R)).toBe(0);
  });
  it("removes the owner's app.users row and login tokens, and leaves another user's sign-in rows (D3b)", async () => {
    const uid = () => `u_${(rid() + rid() + rid()).slice(0, 22).padEnd(22, "x")}`;
    const hex = () => Array.from({ length: 64 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
    const mine = uid(), theirs = uid(), mail = (u: string) => `${u.toLowerCase()}@example.test`;
    const project = `proj-${mine}`, other = `proj-${theirs}`;
    for (const [u, p] of [[mine, project], [theirs, other]] as const) {
      await pool!.query("INSERT INTO app.users (id, email) VALUES ($1,$2)", [u, mail(u)]);
      await pool!.query("INSERT INTO app.projects (id, owner_user_id) VALUES ($1,$2)", [p, u]);
      for (const used of [null, new Date()]) await pool!.query("INSERT INTO app.login_tokens (token_hash, email, expires_at, used_at) VALUES ($1,$2, now() + interval '10 minutes', $3)", [hex(), mail(u), used]);
    }
    const rows = async (u: string) => [
      Number((await pool!.query("SELECT count(*) AS n FROM app.users WHERE id = $1", [u])).rows[0].n),
      Number((await pool!.query("SELECT count(*) AS n FROM app.login_tokens WHERE email = $1", [mail(u)])).rows[0].n),
    ];
    const r = await deleteProjectData(pool!, project);
    expect(r.counts).toMatchObject({ projects: 1, users: 1, login_tokens: 2 });
    expect(await rows(mine)).toEqual([0, 0]);
    expect(await rows(theirs)).toEqual([1, 2]);
    await deleteProjectData(pool!, other);
    expect(await rows(theirs)).toEqual([0, 0]);
  });
  afterAll(async () => {
    await deleteProjectData(pool!, Q);
    await pool!.query("DELETE FROM app.data_requests WHERE project_hash = ANY($1)", [[P, Q].map(projectHash)]);
    await pool!.end();
  });
});
