// Founder chat step 9: the privacy delete and export cover the founder chat thread (`chat_<project>`) as well as the onboarding one.
// pg tests need DATABASE_URL and the migrated schema; the model is a mock, no network. Turn text is synthetic.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { Agent } from "@mastra/core/agent";
import { CHAT_THREAD } from "../src/chat/thread";
import { chatMemoryFor, createChatMemory } from "../src/chat/memory";
import { createStorage } from "../src/mastra/storage";
import { deleteProjectData, exportProjectData, projectHash } from "../src/privacy/delete";
import { assertRegistry, buildRegistry } from "../src/registry";
import { mockModel } from "./helpers/mock-model";

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const rid = () => Math.random().toString(36).slice(2, 10);
const U = `u-${rid()}`;
const P = `smoke-chat-${rid()}`, Q = `smoke-chat-${rid()}`;
const at = (s: number) => new Date(Date.UTC(2026, 10, 25, 9, 0, s));

async function seed(project: string) {
  const q = (s: string, a: unknown[]) => pool!.query(s, a);
  await q("INSERT INTO app.projects (id, owner_user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [project, U]);
  for (const t of [`onb_${project}`, CHAT_THREAD(project)]) {
    await q("INSERT INTO mastra.mastra_threads (id, \"resourceId\", title, \"createdAt\", \"updatedAt\") VALUES ($1,$2,'',now(),now())", [t, U]);
  }
  const msg = (thread: string, role: string, s: number) =>
    q("INSERT INTO mastra.mastra_messages (id, thread_id, content, role, type, \"createdAt\") VALUES ($1,$2,'synthetic turn text',$3,'text',$4)", [`m-${rid()}`, thread, role, at(s)]);
  await msg(`onb_${project}`, "user", 1);
  await msg(CHAT_THREAD(project), "user", 2);
  await msg(CHAT_THREAD(project), "assistant", 3);
  // A paused chat run whose request context holds the project id below the top level (step 8 sets it this way).
  const snapshot = { status: "suspended", requestContext: { chat: { projectId: project } }, context: { step: { payload: { scope: { projectId: project } } } } };
  await q("INSERT INTO mastra.mastra_workflow_snapshot (workflow_name, run_id, snapshot, \"createdAt\", \"updatedAt\") VALUES ('founderChat',$1,$2::jsonb,now(),now())", [`run-${rid()}`, JSON.stringify(snapshot)]);
}

const n = async (sql: string, args: unknown[]) => Number((await pool!.query(sql, args)).rows[0].n);
const held = async (project: string) => ({
  messages: await n("SELECT count(*) AS n FROM mastra.mastra_messages WHERE thread_id = ANY($1)", [[`onb_${project}`, CHAT_THREAD(project)]]),
  threads: await n("SELECT count(*) AS n FROM mastra.mastra_threads WHERE id = ANY($1)", [[`onb_${project}`, CHAT_THREAD(project)]]),
  threadState: await n("SELECT count(*) AS n FROM mastra.mastra_thread_state WHERE \"threadId\" = ANY($1)", [[`onb_${project}`, CHAT_THREAD(project)]]),
  snapshots: await n("SELECT count(*) AS n FROM mastra.mastra_workflow_snapshot WHERE jsonb_path_exists(snapshot, '$.** ? (@.projectId == $p)', jsonb_build_object('p', $1::text))", [project]),
});

describe("registry with decision_log (AC7)", () => {
  it("assertRegistry accepts the built registry, which holds decision_log as a read-only agent tool", () => {
    const entries = assertRegistry(buildRegistry(), {});
    const e = entries.find((x) => x.id === "decision_log");
    expect(e).toMatchObject({ kind: "agent_tool", access: "read", hosts: [], envNames: [], risk: ["read_founder_data"] });
  });
});

describe.skipIf(!pool)("founder chat thread in the privacy delete and export (needs DATABASE_URL and the migrated schema)", () => {
  it("export holds both threads' messages, each marked onboarding or chat, and none of another project (AC5)", async () => {
    await seed(P); await seed(Q);
    const e = await exportProjectData(pool!, P, U);
    expect(e.chat.map((m) => `${m.thread}:${m.role}`)).toEqual(["onboarding:user", "chat:user", "chat:assistant"]);
    expect(e.truncated).not.toContain("chat");
    expect(JSON.stringify(e)).not.toContain(Q);
  });

  it("caps the chat export and says so in truncated", async () => {
    const e = await exportProjectData(pool!, P, U, new Date(), { maxRows: 2 });
    expect(e.chat).toHaveLength(2);
    expect(e.chat.map((m) => m.thread)).toEqual(["onboarding", "chat"]);
    expect(e.truncated).toContain("chat");
  });

  it("delete removes both threads, their messages and the nested-projectId snapshot, and leaves the other project (AC4)", async () => {
    const other = await held(Q);
    expect(other).toMatchObject({ messages: 3, threads: 2, snapshots: 1 });
    const r = await deleteProjectData(pool!, P);
    expect(r.counts).toMatchObject({ chat_messages: 3, chat_threads: 2, workflow_snapshots: 1, projects: 1 });
    expect(await held(P)).toEqual({ messages: 0, threads: 0, threadState: 0, snapshots: 0 });
    expect(await held(Q)).toEqual(other);
  });

  it("a chat turn on the pg store writes no resources row, and the delete leaves nothing of the thread (finding 7)", async () => {
    const R = `smoke-chat-${rid()}`, owner = `u-${rid()}`;
    await pool!.query("INSERT INTO app.projects (id, owner_user_id) VALUES ($1,$2)", [R, owner]);
    const storage = createStorage(url!, { pool: pool! });
    const memory = createChatMemory(storage as never);
    const { model } = mockModel("ok-reply");
    const agent = new Agent({ id: "chat-pg-test", name: "chat-pg-test", instructions: "Reply briefly.", model: model as never, memory });
    await agent.generate("synthetic pg turn", { memory: chatMemoryFor({ projectId: R, userId: owner }) });
    await memory.settled();
    expect(await n("SELECT count(*) AS n FROM mastra.mastra_messages WHERE thread_id = $1", [CHAT_THREAD(R)])).toBe(2);
    expect(await n("SELECT count(*) AS n FROM mastra.mastra_resources WHERE id = $1", [owner])).toBe(0);
    await deleteProjectData(pool!, R);
    expect(await held(R)).toEqual({ messages: 0, threads: 0, threadState: 0, snapshots: 0 });
    await pool!.query("DELETE FROM app.data_requests WHERE project_hash = $1", [projectHash(R)]);
  });

  afterAll(async () => {
    await deleteProjectData(pool!, Q).catch(() => {});
    await pool!.query("DELETE FROM app.data_requests WHERE project_hash = ANY($1)", [[P, Q].map(projectHash)]);
    await pool!.end();
  });
});
