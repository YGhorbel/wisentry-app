// H21b: follow-ups to H21. The overall day cap is named as such when it is what binds, a decided cap item is never reused for a new
// refusal, and a wait-only item gives way to one that offers a raise. Fakes only: memory spend, inbox and insight stores. No model, no network.
import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryInboxStore } from "../src/inbox/store";
import { decideItem } from "../src/inbox/service";
import { memoryInsightStore } from "../src/insights/store";
import { CAP_RUN_KIND } from "../src/spend/cap-inbox";
import { openProjectBudget, type SpendDeps } from "../src/spend/project-budget";
import { memorySpendStore } from "../src/spend/store";

const T0 = new Date("2026-11-18T09:00:00Z");
const DAY = "2026-11-18";
const FOUNDER = { projectUsd: 5, totalUsd: 50, dayProjectUsd: 1, dayTotalUsd: 10 };
const mk = (caps: SpendDeps["caps"] = FOUNDER) => {
  const store = memorySpendStore(), inbox = memoryInboxStore();
  const deps: SpendDeps = { store, clock: () => T0, caps, inbox };
  const svc = { inbox, insights: memoryInsightStore(), spend: store, caps, clock: () => T0, resumeWorkflow: async () => { throw new Error("must not be called"); } };
  return { store, inbox, deps, svc };
};
type Rig = ReturnType<typeof mk>;
const open = (d: Rig, runId: string, holdUsd = 0.5, projectId = "p1") => openProjectBudget(d.deps, { projectId, runKind: "listener", runId, holdUsd });
const paid = (projectId: string, usd: number) => ({ projectId, runKind: "report", runId: `old-${Math.random()}`, kind: "paid" as const, inputTokens: 0, outputTokens: 0, usd, at: T0 });
const capItems = async (d: Rig, projectId = "p1") => (await d.inbox.list(projectId)).filter((i) => i.runKind === CAP_RUN_KIND);
const openItems = async (d: Rig, projectId = "p1") => (await capItems(d, projectId)).filter((i) => i.status === "open");
afterEach(() => vi.restoreAllMocks());
const decide = (d: Rig, id: string, action: "raise_limit" | "wait") => decideItem(d.svc, { projectId: "p1", userId: "u", id, action });

describe("the overall day cap is named when the clamp binds (H21b)", () => {
  it("a project day cap above the overall day cap: the refusal is total_day_cap, wait only", async () => {
    const d = mk({ ...FOUNDER, dayProjectUsd: 3, dayTotalUsd: 2 });
    await d.store.append(paid("p1", 1.8));
    const pb = await open(d, "r1");
    expect(pb).toMatchObject({ ok: false, reason: "total_day_cap" });
    if (!pb.ok) expect(pb.message).toBe("Wisentry reached its overall limit of $2.00 for today. Nothing more runs until 00:00 UTC.");
    expect((await openItems(d)).map((i) => [i.gate, i.detail.reason, i.resume.actions])).toEqual([["day_cap", "total_day_cap", ["wait"]]]);
  });
  it("a per-project day override above the overall day cap is clamped and named total_day_cap", async () => {
    const d = mk();
    await d.store.setDayLimit("p1", 25);
    await d.store.append(paid("p1", 9.8));
    expect(await open(d, "r1")).toMatchObject({ ok: false, reason: "total_day_cap" });
  });
  it("a raise that would lift the project day cap above the overall one does not bring the raise back", async () => {
    const d = mk({ ...FOUNDER, dayTotalUsd: 1.5 });
    await d.store.raiseDay("p1", DAY, 1); // project cap 1 + 1 = 2, clamped to 1.5
    await d.store.append(paid("p1", 1.2));
    expect(await open(d, "r1")).toMatchObject({ ok: false, reason: "total_day_cap" });
    expect((await openItems(d))[0]?.resume.actions).toEqual(["wait"]);
  });
  it("a project day cap below the overall one is still day_cap with a raise", async () => {
    const d = mk();
    await d.store.append(paid("p1", 0.9));
    expect(await open(d, "r1")).toMatchObject({ ok: false, reason: "day_cap" });
    expect((await openItems(d))[0]?.resume.actions).toEqual(["raise_limit", "wait"]);
  });
  it("the project at $1 of $1 and all projects at $10 of $10: the refusal is total_day_cap, wait only (H21c)", async () => {
    const d = mk();
    await d.store.append(paid("p1", 1));
    for (let i = 0; i < 9; i++) await d.store.append(paid(`q${i}`, 1));
    const pb = await open(d, "r1");
    expect(pb).toMatchObject({ ok: false, reason: "total_day_cap" });
    if (!pb.ok) expect(pb.message).toBe("Wisentry reached its overall limit of $10.00 for today. Nothing more runs until 00:00 UTC.");
    expect((await openItems(d)).map((i) => [i.gate, i.detail.reason, i.resume.actions])).toEqual([["day_cap", "total_day_cap", ["wait"]]]);
  });
  it("a run stopped mid-way under the clamp names total_day_cap, even when only this project spent today", async () => {
    const d = mk({ ...FOUNDER, dayProjectUsd: 3, dayTotalUsd: 2 });
    await d.store.append(paid("p1", 0.5));
    const pb = await open(d, "r1");
    if (!pb.ok) throw new Error("expected an open budget");
    expect(pb.budget.quote("paid", { usd: 10 })).toBe(false);
    expect(pb.stopReason()).toBe("total_day_cap");
  });
});

describe("a decided cap item is never reused (H21b)", () => {
  it("after a day raise is used up, the next refusal opens a fresh item that offers raise again", async () => {
    const d = mk();
    await d.store.append(paid("p1", 0.9));
    await open(d, "r1");
    const [first] = await openItems(d);
    expect(await decide(d, first!.id, "raise_limit")).toEqual({ ok: true, status: "approved" });
    expect(await open(d, "r2")).toMatchObject({ ok: true }); // the raise made room: 0.9 + 0.5 <= 2
    await d.store.append(paid("p1", 0.9)); // spent 1.8 of 2
    expect(await open(d, "r3")).toMatchObject({ ok: false, reason: "day_cap" });
    const now = await openItems(d);
    expect(now).toHaveLength(1);
    expect(now[0]!.id).not.toBe(first!.id);
    expect(now[0]).toMatchObject({ gate: "day_cap", detail: { reason: "day_cap", raiseUsd: 1 }, resume: { actions: ["raise_limit", "wait"] } });
    expect((await d.inbox.get("p1", first!.id))?.status).toBe("approved");
  });
  it("one item gives one raise: the answered item cannot be raised again, the fresh one can", async () => {
    const d = mk();
    await d.store.append(paid("p1", 0.9));
    await open(d, "r1");
    const [first] = await openItems(d);
    await decide(d, first!.id, "raise_limit");
    await d.store.append(paid("p1", 1));
    await open(d, "r2");
    const [second] = await openItems(d);
    expect(await decide(d, first!.id, "raise_limit")).toEqual({ ok: false, error: "not_open" });
    expect(await decide(d, second!.id, "raise_limit")).toEqual({ ok: true, status: "approved" });
    expect((await d.store.dayLimit("p1", DAY)).raiseUsd).toBe(2);
  });
  it("after a wait answer, a new refusal opens a fresh item", async () => {
    const d = mk();
    await d.store.append(paid("p1", 0.9));
    await open(d, "r1");
    const [first] = await openItems(d);
    expect(await decide(d, first!.id, "wait")).toEqual({ ok: true, status: "declined" });
    await open(d, "r2");
    const now = await openItems(d);
    expect(now).toHaveLength(1);
    expect(now[0]!.id).not.toBe(first!.id);
    expect(await capItems(d)).toHaveLength(2);
  });
  it("after a month raise is used up, the next month refusal opens a fresh monthly item", async () => {
    const d = mk({ projectUsd: 1, totalUsd: 50 });
    await d.store.append(paid("p1", 0.9));
    await open(d, "r1");
    const [first] = await openItems(d);
    await decide(d, first!.id, "raise_limit"); // month limit 1 + 5 = 6
    await d.store.append(paid("p1", 5));
    expect(await open(d, "r2")).toMatchObject({ ok: false, reason: "monthly_cap" });
    const now = await openItems(d);
    expect(now.map((i) => [i.gate, i.resume.actions])).toEqual([["monthly_cap", ["raise_limit", "wait"]]]);
    expect(now[0]!.id).not.toBe(first!.id);
  });
  it("repeated refusals while an item is open keep that one item", async () => {
    const d = mk();
    await d.store.append(paid("p1", 0.9));
    for (const r of ["r1", "r2", "r3"]) await open(d, r);
    expect(await capItems(d)).toHaveLength(1);
  });
});

describe("the item offers what the latest refusal allows (H21b)", () => {
  // p2 may spend up to $10 a day (and $50 a month), so its live hold can fill the overall day cap while p1 still has room in its own.
  const fillTotal = async (d: Rig, usd: number) => {
    await d.store.setDayLimit("p2", 10);
    await d.store.setLimit("p2", 50);
    const pb = await open(d, "p2-run", usd, "p2");
    if (!pb.ok) throw new Error("expected the p2 hold");
    return pb;
  };
  it("a wait-only item open from the overall day cap gives way to a raise item at the project day cap", async () => {
    const d = mk();
    await d.store.append(paid("p1", 0.3));
    const p2 = await fillTotal(d, 9.5);
    expect(await open(d, "r1")).toMatchObject({ ok: false, reason: "total_day_cap" });
    const [waitOnly] = await openItems(d);
    expect(waitOnly!.resume.actions).toEqual(["wait"]);
    await p2.close(); // the overall room comes back
    await d.store.append(paid("p1", 0.4)); // p1 now at 0.7 of 1
    expect(await open(d, "r2")).toMatchObject({ ok: false, reason: "day_cap" });
    const now = await openItems(d);
    expect(now).toHaveLength(1);
    expect(now[0]).toMatchObject({ detail: { reason: "day_cap", raiseUsd: 1 }, resume: { actions: ["raise_limit", "wait"] } });
    expect((await d.inbox.get("p1", waitOnly!.id))?.status).toBe("cancelled");
  });
  it("a wait answer at the overall day cap does not stop a later project day cap from offering a raise", async () => {
    const d = mk();
    await d.store.append(paid("p1", 0.3));
    const p2 = await fillTotal(d, 9.5);
    await open(d, "r1");
    const [waitOnly] = await openItems(d);
    await decide(d, waitOnly!.id, "wait");
    await p2.close();
    await d.store.append(paid("p1", 0.4));
    await open(d, "r2");
    expect((await openItems(d)).map((i) => i.resume.actions)).toEqual([["raise_limit", "wait"]]);
  });
  it("a raise item open from the project day cap gives way to wait only once the overall day cap binds", async () => {
    const d = mk();
    const own = await open(d, "p1-run", 0.6); // p1's own live hold fills its day cap
    if (!own.ok) throw new Error("expected the p1 hold");
    expect(await open(d, "r1")).toMatchObject({ ok: false, reason: "day_cap" });
    const [raise] = await openItems(d);
    await own.close(); // p1 back to 0 of 1
    await fillTotal(d, 9.6);
    expect(await open(d, "r2")).toMatchObject({ ok: false, reason: "total_day_cap" });
    const now = await openItems(d);
    expect(now.map((i) => [i.detail.reason, i.resume.actions])).toEqual([["total_day_cap", ["wait"]]]);
    expect(await decide(d, raise!.id, "raise_limit")).toEqual({ ok: false, error: "not_open" });
  });
  it("an inbox that cannot list is logged by class only and the refusal stands", async () => {
    const d = mk();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    d.deps.inbox = { ...d.inbox, list: async () => { throw new Error("down for founder@example.com"); } };
    await d.store.append(paid("p1", 0.9));
    expect(await open(d, "r1")).toMatchObject({ ok: false, reason: "day_cap" });
    const logged = [...warn.mock.calls, ...err.mock.calls].map((c) => c.map(String).join(" ")).join("\n");
    expect(logged).toContain("spend.cap_inbox");
    expect(logged).not.toContain("founder@example.com");
  });
});
