import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { Detail } from "../src/inbox/schema";
import { decideItem } from "../src/inbox/service";
import { memoryInboxStore, pgInboxStore } from "../src/inbox/store";
import { memoryInsightStore } from "../src/insights/store";
import { alertDetail, routeAlertToInbox } from "../src/monitor/inbox";
import { runMonitor } from "../src/monitor/run";
import type { AlertRow } from "../src/monitor/run-store";
import { memorySpendStore } from "../src/spend/store";
import { makeWorld, type Post } from "./helpers/monitor-fakes";

const NOW = new Date("2026-11-12T09:00:00Z");
const alert = (over: Partial<AlertRow> = {}): AlertRow => ({ id: "alr_abcdefghij0123456789", projectId: "proj-a", runId: "mrun_x", rule: "theme_recurring", subjectKind: "theme", subjectId: "mth_abcdefghij0123456789", day: "2026-11-12", before: { days: 2, sources: 3 }, after: { days: 3, sources: 4 }, evidenceIds: ["ev_1", "ev_2"], status: "routed", createdAt: NOW, ...over });
const post = (topic: number, n: number, day: string, host: string): Post => ({ topic, n, day, host });

describe("alerts in the inbox", () => {
  it("the detail holds ids, the day and numbers only, and passes the inbox's own check", () => {
    const d = alertDetail(alert());
    expect(d).toMatchObject({ alertId: "alr_abcdefghij0123456789", rule: "theme_recurring", subjectId: "mth_abcdefghij0123456789", day: "2026-11-12", evidenceCount: 2, b_days: 2, a_days: 3, a_sources: 4 });
    expect(Detail.safeParse(d).success).toBe(true);
    expect(alertDetail(alert({ before: { note: "free text here", ok: true, none: null } })).b_note).toBeUndefined(); // a text value never goes in
  });
  it("opens one item per alert, even when called twice, with acknowledge and dismiss", async () => {
    const inbox = memoryInboxStore();
    const route = routeAlertToInbox(inbox, () => NOW);
    await route(alert()); await route(alert());
    const items = await inbox.list("proj-a");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ gate: "alert", runKind: "monitor_alert", runId: "alr_abcdefghij0123456789", status: "open", resume: { kind: "none", actions: ["acknowledge", "dismiss"] } });
    expect(await inbox.list("proj-b")).toEqual([]);
  });
  it("acknowledging or dismissing records the decision and continues nothing", async () => {
    const inbox = memoryInboxStore();
    await routeAlertToInbox(inbox, () => NOW)(alert());
    const [item] = await inbox.list("proj-a");
    const deps = { inbox, insights: memoryInsightStore(), spend: memorySpendStore(), caps: { projectUsd: 5, totalUsd: 50 }, clock: () => NOW, resumeWorkflow: async () => { throw new Error("must not be called"); } };
    expect(await decideItem(deps, { projectId: "proj-a", userId: "u", id: item!.id, action: "approve" })).toEqual({ ok: false, error: "bad_action" });
    expect(await decideItem(deps, { projectId: "proj-a", userId: "u", id: item!.id, action: "acknowledge" })).toEqual({ ok: true, status: "approved" });
    expect(await decideItem(deps, { projectId: "proj-a", userId: "u", id: item!.id, action: "dismiss" })).toEqual({ ok: false, error: "not_open" });
  });
  it("end to end: a recurring theme raises an alert and exactly one inbox item", async () => {
    const w = makeWorld(); const p = w.project();
    const inbox = memoryInboxStore();
    w.deps.route = routeAlertToInbox(inbox, w.deps.clock);
    await w.add(p, [post(1, 1, "2026-11-10", "a.example"), post(1, 2, "2026-11-10", "b.example"), post(1, 3, "2026-11-10", "c.example")]);
    await runMonitor(w.deps, { projectId: p, trigger: "schedule" });
    w.setDay("2026-11-11"); await w.add(p, [post(1, 4, "2026-11-11", "d.example")]); await runMonitor(w.deps, { projectId: p, trigger: "schedule" });
    w.setDay("2026-11-12"); await w.add(p, [post(1, 5, "2026-11-12", "e.example")]); await runMonitor(w.deps, { projectId: p, trigger: "schedule" });
    const items = await inbox.list(p);
    expect(items).toHaveLength(1);
    expect(items[0]!.detail).toMatchObject({ rule: "theme_recurring", a_days: 3 });
    expect(JSON.stringify(items[0])).not.toMatch(/post test-mon/); // no post text anywhere
  });
  it("a failing inbox never fails the run: the alert is kept and the failure is counted", async () => {
    const w = makeWorld(); const p = w.project();
    w.deps.route = async () => { throw new Error("inbox down"); };
    await runMonitor(w.deps, { projectId: p, trigger: "schedule" });
    await w.add(p, [post(1, 1, "2026-11-10", "a.example"), post(1, 2, "2026-11-11", "b.example"), post(1, 3, "2026-11-12", "c.example")]);
    w.setDay("2026-11-12");
    const r = await runMonitor(w.deps, { projectId: p, trigger: "schedule" });
    expect(r.status).toBe("done");
    expect(r.counts.route_failed).toBe(1);
    expect(await w.store.listAlerts(p, { status: "routed" })).toHaveLength(1);
  });
});

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
describe.skipIf(!pool)("alert items in the real inbox table (needs DATABASE_URL and the migrated schema)", () => {
  const project = `test-mon-${Math.random().toString(36).slice(2, 10)}`;
  afterAll(async () => { await pool!.query("DELETE FROM app.inbox_items WHERE project_id = $1", [project]); await pool!.end(); });
  it("the gate column accepts an alert, once per alert, and decides it", async () => {
    const inbox = pgInboxStore(pool!);
    const route = routeAlertToInbox(inbox, () => NOW);
    await route(alert({ projectId: project })); await route(alert({ projectId: project }));
    const items = await inbox.list(project);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ gate: "alert", status: "open", resume: { kind: "none", actions: ["acknowledge", "dismiss"] } });
    expect(await inbox.decide(project, items[0]!.id, "approved", "u", NOW)).toBe(true);
  });
});
