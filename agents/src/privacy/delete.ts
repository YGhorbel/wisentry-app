import { createHash } from "node:crypto";
import type pg from "pg";
import { CHAT_THREAD } from "../chat/thread";
import { EXPORT_SKIP_COLUMNS, PROJECT_TABLES } from "./tables";

export const projectHash = (projectId: string): string => createHash("sha256").update(`project:${projectId}`).digest("hex").slice(0, 16);
const ONBOARDING_THREAD = (projectId: string) => `onb_${projectId}`;
/** Both of a project's Mastra threads: the onboarding chat and the founder chat (step 9). */
const THREADS = (projectId: string): string[] => [ONBOARDING_THREAD(projectId), CHAT_THREAD(projectId)];
const MAX_ROWS_PER_TABLE = 50_000;

/** Work that is still writing: a delete would be followed by new rows for a project that no longer exists. */
export class RunInProgress extends Error { constructor() { super("a run is in progress for this project"); this.name = "RunInProgress"; } }
const RUNNING: Array<[string, string]> = [["listener_runs", "running"], ["insight_runs", "running"], ["reports", "running"], ["vis_runs", "running"], ["runs", "running"]];

export type DeleteReceipt = { receiptId: number; counts: Record<string, number> };

/**
 * Deletes everything held for one project in one transaction: every project table, both chats (the onboarding and founder chat threads and their messages), paused and finished
 * workflow snapshots that name the project, and the project row. When the owner then owns no other project, their sign-in rows go too (D3b):
 * open and spent links (app.login_tokens, by the user's email) and the app.users row. The receipt stores a hash of the project id and the row counts,
 * nothing else.
 * Traces carry no text (finding 7) and expire on their own; a best-effort pass also removes this project's trace rows.
 */
export async function deleteProjectData(pool: pg.Pool, projectId: string, now: Date = new Date()): Promise<DeleteReceipt> {
  const c = await pool.connect();
  const counts: Record<string, number> = {};
  let receiptId = 0;
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`project:${projectId}`]);
    for (const [t, st] of RUNNING) if ((await c.query(`SELECT 1 FROM app.${t} WHERE project_id = $1 AND status = $2 LIMIT 1`, [projectId, st])).rowCount) throw new RunInProgress();
    receiptId = (await c.query("INSERT INTO app.data_requests (project_hash, kind, requested_at) VALUES ($1,'delete',$2) RETURNING id", [projectHash(projectId), now])).rows[0].id;
    // The spend record is kept (the month's overall total must not drop when a project is deleted): its project id becomes an erased hash,
    // and its link to the deleted workflow run (wf_run_id, 0035) is dropped.
    await c.query("SELECT set_config('app.erase_project', 'on', true)");
    counts.spend_events = (await c.query("UPDATE app.spend_events SET project_id = 'erased:' || $2, run_id = 'erased', wf_run_id = NULL WHERE project_id = $1", [projectId, projectHash(projectId)])).rowCount ?? 0;
    await c.query("SELECT set_config('app.erase_project', 'off', true)");
    for (const t of PROJECT_TABLES) if (t !== "spend_events") counts[t] = (await c.query(`DELETE FROM app.${t} WHERE project_id = $1`, [projectId])).rowCount ?? 0;
    counts.chat_messages = (await c.query("DELETE FROM mastra.mastra_messages WHERE thread_id = ANY($1)", [THREADS(projectId)])).rowCount ?? 0;
    counts.chat_threads = (await c.query("DELETE FROM mastra.mastra_threads WHERE id = ANY($1)", [THREADS(projectId)])).rowCount ?? 0;
    counts.workflow_snapshots = (await c.query("DELETE FROM mastra.mastra_workflow_snapshot WHERE jsonb_path_exists(snapshot, '$.** ? (@.projectId == $p)', jsonb_build_object('p', $1::text))", [projectId])).rowCount ?? 0;
    const owner: string | undefined = (await c.query("SELECT owner_user_id FROM app.projects WHERE id = $1", [projectId])).rows[0]?.owner_user_id;
    counts.projects = (await c.query("DELETE FROM app.projects WHERE id = $1", [projectId])).rowCount ?? 0;
    counts.login_tokens = 0; counts.users = 0;
    if (owner) {
      // Tokens first: they are found through the user's email. Both only once the owner has no project left.
      const alone = "NOT EXISTS (SELECT 1 FROM app.projects WHERE owner_user_id = $1)";
      counts.login_tokens = (await c.query(`DELETE FROM app.login_tokens WHERE email = (SELECT email FROM app.users WHERE id = $1) AND ${alone}`, [owner])).rowCount ?? 0;
      counts.users = (await c.query(`DELETE FROM app.users WHERE id = $1 AND ${alone}`, [owner])).rowCount ?? 0;
    }
    await c.query("UPDATE app.data_requests SET done_at = $2, counts = $3 WHERE id = $1", [receiptId, now, JSON.stringify(counts)]);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally { c.release(); }
  // Best effort, outside the transaction: trace rows that name the project. They hold no text and expire after 30 days anyway.
  try { counts.trace_spans = (await pool.query(`DELETE FROM mastra_obs.mastra_span_events WHERE "metadataRaw"->>'projectId' = $1`, [projectId])).rowCount ?? 0; } catch { counts.trace_spans = -1; }
  return { receiptId, counts };
}

export type ChatExportRow = { thread: "onboarding" | "chat"; role: string; createdAt: unknown; content: unknown };
export type ProjectExport = { exportedAt: string; project: string; tables: Record<string, unknown[]>; chat: ChatExportRow[]; consents: unknown[]; truncated: string[] };

/**
 * Everything held for the project as one JSON object. Vector columns are left out. Each table, and the messages of both chat threads
 * (each row marked onboarding or chat), is capped at 50,000 rows and listed in `truncated` when it is cut. `opts.maxRows` lowers the cap for tests.
 */
export async function exportProjectData(pool: pg.Pool, projectId: string, userId: string, now: Date = new Date(), opts: { maxRows?: number } = {}): Promise<ProjectExport> {
  const cap = Math.min(MAX_ROWS_PER_TABLE, Math.max(1, Math.floor(opts.maxRows ?? MAX_ROWS_PER_TABLE)));
  const skip = EXPORT_SKIP_COLUMNS.map((c) => `- '${c}'`).join(" ");
  const tables: Record<string, unknown[]> = {};
  const truncated: string[] = [];
  for (const t of [...PROJECT_TABLES].reverse()) { // parents first reads more naturally
    const r = await pool.query(`SELECT to_jsonb(t) ${skip} AS r FROM app.${t} t WHERE project_id = $1 LIMIT ${cap + 1}`, [projectId]);
    if (r.rows.length > cap) { truncated.push(t); r.rows.pop(); }
    if (r.rows.length) tables[t] = r.rows.map((x) => x.r);
  }
  const onb = ONBOARDING_THREAD(projectId);
  const msgs = (await pool.query(`SELECT thread_id, role, "createdAt", content FROM mastra.mastra_messages WHERE thread_id = ANY($1) ORDER BY "createdAt", id LIMIT ${cap + 1}`, [THREADS(projectId)])).rows;
  if (msgs.length > cap) { truncated.push("chat"); msgs.pop(); }
  const chat: ChatExportRow[] = msgs.map((m) => ({ thread: m.thread_id === onb ? "onboarding" : "chat", role: m.role, createdAt: m.createdAt, content: m.content }));
  const consents = (await pool.query("SELECT kind, version, granted_at, withdrawn_at FROM app.consents WHERE user_id = $1", [userId])).rows;
  await pool.query("INSERT INTO app.data_requests (project_hash, kind, requested_at, done_at, counts) VALUES ($1,'export',$2,$2,$3)", [projectHash(projectId), now, JSON.stringify(Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length])))]);
  return { exportedAt: now.toISOString(), project: projectId, tables, chat, consents, truncated };
}
