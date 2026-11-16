import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { decideItem } from "../src/inbox/service";
import { memoryInboxStore, pgInboxStore, type InboxStore } from "../src/inbox/store";
import { memorySpendStore } from "../src/spend/store";
import { memoryInsightStore } from "../src/insights/store";

const rid = () => Math.random().toString(36).slice(2, 10);
const T0 = new Date("2026-11-16T10:00:00Z");
const quote = (project: string, runId = `run-${rid()}`) => ({ projectId: project, runKind: "insight_explore", runId, now: T0, gate: "quote" as const, detail: { calls: 12, usd: 0.4 }, resume: { kind: "workflow" as const, workflowId: "insightExplore", runId: "wf-1", stepId: "quote", actions: ["approve" as const, "decline" as const] } });

function contract(name: string, make: () => { store: InboxStore; project: string }) {
  describe(name, () => {
    it("opens once per wait: opening the same wait again returns the first item", async () => {
      const { store, project } = make();
      const q = quote(project);
      const a = await store.open(q); const b = await store.open(q);
      expect(a.created).toBe(true); expect(b).toEqual({ id: a.id, created: false });
      expect(await store.list(project)).toHaveLength(1);
    });
    it("keeps projects apart and decides an item only once", async () => {
      const { store, project } = make();
      const { id } = await store.open(quote(project));
      expect(await store.get(`${project}-other`, id)).toBeUndefined();
      expect(await store.decide(`${project}-other`, id, "approved", "u", T0)).toBe(false);
      expect(await store.decide(project, id, "approved", "alice", T0)).toBe(true);
      expect(await store.decide(project, id, "declined", "bob", T0)).toBe(false);
      expect((await store.get(project, id))).toMatchObject({ status: "approved", decidedBy: "alice" });
      await store.reopen(project, id);
      expect((await store.get(project, id))?.status).toBe("open");
    });
    it("refuses text in the detail", async () => {
      const { store, project } = make();
      await expect(store.open({ ...quote(project), detail: { note: "x".repeat(200) } })).rejects.toThrow();
    });
    it("expires open items whose time is up", async () => {
      const { store, project } = make();
      await store.open(quote(project));
      expect((await store.expireDue(new Date(T0.getTime() + 8 * 24 * 3600 * 1000))).filter((i) => i.projectId === project)).toHaveLength(1); // other tests' open items may expire in the same call
      expect(await store.list(project, "open")).toHaveLength(0);
    });
  });
}
contract("memory inbox store", () => ({ store: memoryInboxStore(), project: `test-inbox-${rid()}` }));

describe("monthly limit items", () => {
  it("raising the limit lifts it by the offered amount but never past the overall limit", async () => {
    const inbox = memoryInboxStore(), spend = memorySpendStore();
    const svc = { inbox, insights: memoryInsightStore(), spend, caps: { projectUsd: 5, totalUsd: 8 }, clock: () => T0, resumeWorkflow: async () => {} };
    const mk = async (runId: string) => (await inbox.open({ projectId: "p", gate: "monthly_cap", runKind: "report", runId, now: T0, detail: { reason: "monthly_cap", raiseUsd: 5 }, resume: { kind: "limit", actions: ["raise_limit", "wait"] } })).id;
    expect(await decideItem(svc, { projectId: "p", userId: "u", id: await mk("cap-1"), action: "raise_limit" })).toEqual({ ok: true, status: "approved" });
    expect(await spend.limit("p")).toBe(8); // 5 + 5 would be 10: held at the overall limit
    expect(await decideItem(svc, { projectId: "p", userId: "u", id: await mk("cap-2"), action: "wait" })).toEqual({ ok: true, status: "declined" });
    expect(await spend.limit("p")).toBe(8);
  });
});

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
const made: string[] = [];
describe.skipIf(!pool)("postgres inbox store (needs DATABASE_URL and the migrated schema)", () => {
  contract("pg", () => { const project = `test-inbox-${rid()}`; made.push(project, `${project}-other`); return { store: pgInboxStore(pool!), project }; });
  afterAll(async () => { await pool!.query("DELETE FROM app.inbox_items WHERE project_id = ANY($1)", [made]); await pool!.end(); });
});
