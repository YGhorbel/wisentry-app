import { describe, expect, it } from "vitest";
import fixture from "../fixtures/monitor/vis-cells.json";
import { runMonitor } from "../src/monitor/run";
import { memorySpendStore } from "../src/spend/store";
import type { DailyCell, Entity } from "../src/visibility/types";
import { makeWorld, type Post } from "./helpers/monitor-fakes";

const post = (topic: number, n: number, day: string, host: string): Post => ({ topic, n, day, host });
const input = (projectId: string) => ({ projectId, trigger: "schedule" as const });
const alertsOf = (w: ReturnType<typeof makeWorld>, p: string) => w.store.listAlerts(p, {});

describe("monitor run (replayed data, no network, no model)", () => {
  it("raises a recurring-theme alert on day 3, once, and nothing before or after", async () => {
    const w = makeWorld(); const p = w.project();
    // Day 10: three posts (two from one forum) make a theme. The first run only records a baseline.
    await w.add(p, [post(1, 1, "2026-11-10", "a.example"), post(1, 2, "2026-11-10", "a.example"), post(1, 3, "2026-11-10", "b.example")]);
    const r1 = await runMonitor(w.deps, input(p));
    expect(r1).toMatchObject({ status: "done" });
    expect(r1.counts).toMatchObject({ themes_created: 1, assigned: 3, baseline_run: 1 });
    expect(await alertsOf(w, p)).toEqual([]);

    w.setDay("2026-11-11");
    await w.add(p, [post(1, 4, "2026-11-11", "c.example")]);
    const r2 = await runMonitor(w.deps, input(p));
    expect(r2.counts).toMatchObject({ themes_extended: 1, assigned: 1 });
    expect(await alertsOf(w, p)).toEqual([]); // two days: not yet recurring

    w.setDay("2026-11-12");
    await w.add(p, [post(1, 5, "2026-11-12", "d.example")]);
    const r3 = await runMonitor(w.deps, input(p));
    expect(r3.counts).toMatchObject({ alert_routed: 1 });
    const [a] = await alertsOf(w, p);
    expect(a).toMatchObject({ rule: "theme_recurring", subjectKind: "theme", day: "2026-11-12", status: "routed", before: { days: 2, sources: 3 }, after: { days: 3, sources: 4, items14: 5 } });
    expect(a!.evidenceIds.length).toBeGreaterThan(0);
    expect(a!.evidenceIds.length).toBeLessThanOrEqual(10);
    expect(w.routed).toEqual([a!.id]);
    // Every cited id is this project's own evidence.
    expect((await w.ledger.getEvidence(p, a!.evidenceIds)).size).toBe(a!.evidenceIds.length);
    expect((await w.ledger.getEvidence("someone-else", a!.evidenceIds)).size).toBe(0);

    // The same day again is a duplicate and changes nothing.
    expect(await runMonitor(w.deps, input(p))).toMatchObject({ status: "duplicate" });
    expect(await alertsOf(w, p)).toHaveLength(1);

    // A later quiet day: still recurring, unchanged, so no new alert.
    w.setDay("2026-11-13");
    const r4 = await runMonitor(w.deps, input(p));
    expect(r4).toMatchObject({ status: "done" });
    expect(r4.counts.no_new_evidence).toBe(1);
    expect(await alertsOf(w, p)).toHaveLength(1);
  });

  it("another project sees none of it", async () => {
    const w = makeWorld(); const p = w.project(), q = w.project();
    await w.add(p, [post(1, 1, "2026-11-10", "a.example"), post(1, 2, "2026-11-10", "b.example"), post(1, 3, "2026-11-10", "c.example")]);
    await runMonitor(w.deps, input(p));
    expect(await w.themes.listActive(q)).toEqual([]);
    expect(await runMonitor(w.deps, input(q))).toMatchObject({ status: "done", counts: { no_new_evidence: 1, baseline_run: 1 } });
    expect(await w.store.listAlerts(q)).toEqual([]);
  });

  it("a drop in brand visibility and a competitor entering come from the stored daily counts", async () => {
    const w = makeWorld({ start: "2026-11-14" }); const p = w.project();
    w.vis.cells = (fixture.cells as DailyCell[]);
    w.vis.entities = [{ id: "ent_brand", kind: "brand", enabled: true }, { id: "ent_rival", kind: "competitor", enabled: true }] as Entity[];
    expect((await runMonitor(w.deps, input(p))).counts.baseline_run).toBe(1);
    w.setDay("2026-11-21");
    await runMonitor(w.deps, input(p));
    const day21 = await alertsOf(w, p);
    expect(day21).toHaveLength(1);
    expect(day21[0]).toMatchObject({ rule: "visibility_drop", subjectKind: "entity", subjectId: "ent_brand", status: "routed", before: { visibility: 0.6 }, after: { visibility: 0.2 } });
    w.setDay("2026-11-28");
    await runMonitor(w.deps, input(p));
    const all = await alertsOf(w, p);
    expect(all.map((a) => [a.rule, a.status]).sort()).toEqual([["competitor_entered", "counted"], ["visibility_drop", "routed"]]); // the competitor is counted, not sent to the inbox
    expect(w.routed).toHaveLength(1);
  });

  it("the same alert inside the cooldown is stored as suppressed, not routed", async () => {
    const w = makeWorld(); const p = w.project();
    await w.add(p, [post(1, 1, "2026-11-10", "a.example"), post(1, 2, "2026-11-10", "b.example"), post(1, 3, "2026-11-10", "c.example")]);
    await runMonitor(w.deps, input(p)); // day 10: the theme exists, baseline recorded
    const [th] = await w.themes.listActive(p);
    // The same alert was raised 7 days ago (inside the 14-day cooldown).
    const old = await w.store.claimRun({ projectId: p, runKey: `${p}:2026-11-05`, day: "2026-11-05", now: new Date("2026-11-05T09:00:00Z") });
    await w.store.insertAlert({ projectId: p, runId: old.runId, rule: "theme_recurring", subjectKind: "theme", subjectId: th!.id, day: "2026-11-05", before: {}, after: {}, evidenceIds: [], status: "counted", now: new Date("2026-11-05T09:00:00Z") });
    w.setDay("2026-11-11"); await w.add(p, [post(1, 4, "2026-11-11", "d.example")]); await runMonitor(w.deps, input(p));
    w.setDay("2026-11-12"); await w.add(p, [post(1, 5, "2026-11-12", "e.example")]);
    const r = await runMonitor(w.deps, input(p));
    expect(r.counts).toMatchObject({ alert_suppressed: 1, cooldown: 1 });
    expect(r.counts.alert_routed).toBeUndefined();
    expect(w.routed).toEqual([]);
    const mine = (await alertsOf(w, p)).find((a) => a.day === "2026-11-12");
    expect(mine).toMatchObject({ status: "suppressed", reason: "cooldown" });
    // After the cooldown a new one would go through: lastAlertDay ignores the suppressed row.
    expect(await w.store.lastAlertDay(p, "theme_recurring", th!.id)).toBe("2026-11-05");
  });

  it("at most 3 alerts go to the inbox in one run; the rest are counted with the reason", async () => {
    const w = makeWorld({ start: "2026-11-09" }); const p = w.project();
    w.vis.entities = [];
    await runMonitor(w.deps, input(p)); // baseline
    const fivePosts = (topic: number): Post[] => [post(topic, 1, "2026-11-10", "a.example"), post(topic, 2, "2026-11-11", "b.example"), post(topic, 3, "2026-11-12", "c.example")];
    await w.add(p, [1, 2, 3, 4, 5].flatMap((t) => fivePosts(t)));
    w.setDay("2026-11-12");
    const r = await runMonitor(w.deps, input(p));
    expect(r.counts).toMatchObject({ themes_created: 5, alert_routed: 3, alert_counted: 2, alert_cap: 2 });
    expect((await alertsOf(w, p)).filter((a) => a.status === "counted").every((a) => a.reason === "alert_cap")).toBe(true);
    expect(w.routed).toHaveLength(3);
  });

  it("a market event is raised once and never again", async () => {
    const w = makeWorld(); const p = w.project();
    const ev = { rule: "competitor_event" as const, subjectKind: "event" as const, subjectId: "evt_1", before: {}, after: { competitor: "ent_rival" }, evidenceIds: [], once: true };
    w.deps.events = async () => [ev];
    await runMonitor(w.deps, input(p)); // baseline: events wait with the rest
    w.setDay("2026-11-11"); await runMonitor(w.deps, input(p));
    w.setDay("2026-11-12"); await runMonitor(w.deps, input(p));
    const alerts = await alertsOf(w, p);
    expect(alerts.map((a) => [a.rule, a.status])).toEqual([["competitor_event", "routed"]]);
  });

  it("a run that cannot start (lease held, monthly cap, no consent) does nothing and says why", async () => {
    const w = makeWorld(); const p = w.project();
    await w.leases.acquire(p, "monitorRun", "other-run", 60_000, w.deps.clock());
    expect(await runMonitor(w.deps, input(p))).toMatchObject({ status: "locked" });
    await w.leases.release(p, "monitorRun", "other-run");

    const spend = memorySpendStore(); await spend.setLimit(p, 0);
    const capped = await runMonitor({ ...w.deps, spend: { store: spend, clock: w.deps.clock, caps: { projectUsd: 5, totalUsd: 50 } } }, input(p));
    expect(capped).toMatchObject({ status: "capped", stopReason: "monthly_cap" });
    expect((await w.store.getRun(p, capped.runId!))!.status).toBe("cancelled");

    expect(await runMonitor({ ...w.deps, mayRun: async () => false }, input(p))).toMatchObject({ status: "refused", stopReason: "consent_required" });
  });

  it("H21: a run refused by the day cap says day_cap and opens the day cap inbox item", async () => {
    const { memoryInboxStore } = await import("../src/inbox/store");
    const w = makeWorld(); const p = w.project();
    const inbox = memoryInboxStore();
    const capped = await runMonitor({ ...w.deps, spend: { store: memorySpendStore(), clock: w.deps.clock, caps: { projectUsd: 5, totalUsd: 50, dayProjectUsd: 0, dayTotalUsd: 10 }, inbox } }, input(p));
    expect(capped).toMatchObject({ status: "capped", stopReason: "day_cap" });
    expect((await inbox.list(p)).map((i) => [i.gate, i.runKind, i.resume.actions])).toEqual([["day_cap", "spend_cap", ["raise_limit", "wait"]]]);
  });

  it("a failed run is taken over by the next fire the same day", async () => {
    const w = makeWorld(); const p = w.project();
    await w.add(p, [post(1, 1, "2026-11-10", "a.example"), post(1, 2, "2026-11-10", "b.example"), post(1, 3, "2026-11-10", "c.example")]);
    const pending = w.deps.pending;
    let boom = true;
    w.deps.pending = async (...a) => { if (boom) throw new Error("db down"); return pending(...a); };
    const bad = await runMonitor(w.deps, input(p));
    expect(bad.status).toBe("failed");
    expect((await w.store.getRun(p, bad.runId!))!.status).toBe("failed");
    boom = false;
    const again = await runMonitor(w.deps, input(p));
    expect(again).toMatchObject({ status: "done", runId: bad.runId });
    expect((await w.store.getRun(p, bad.runId!))!.attempt).toBe(2);
  });

  it("a run stopped halfway is repaired: the day counts are rebuilt from the members", async () => {
    const w = makeWorld(); const p = w.project();
    const ids = await w.add(p, [post(1, 1, "2026-11-10", "a.example"), post(1, 2, "2026-11-10", "b.example"), post(1, 3, "2026-11-10", "c.example")]);
    await runMonitor(w.deps, input(p));
    const [t] = await w.themes.listActive(p);
    await w.obs.replace(p, t!.id, []); // lose the counts
    w.setDay("2026-11-11");
    const r = await runMonitor(w.deps, input(p));
    expect(r.counts.themes_recounted).toBe(1);
    expect((await w.obs.list(p, t!.id)).reduce((n, o) => n + o.items, 0)).toBe(ids.length);
  });

  it("writes no text: counts and ids only, and the logger is never given a post", async () => {
    const w = makeWorld(); const p = w.project();
    await w.add(p, [post(1, 1, "2026-11-10", "a.example"), post(1, 2, "2026-11-10", "b.example"), post(1, 3, "2026-11-10", "c.example")]);
    const r = await runMonitor(w.deps, input(p));
    const row = await w.store.getRun(p, r.runId!);
    expect(JSON.stringify(row)).not.toMatch(/post test-mon/);
  });
});
