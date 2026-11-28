// H20 (issue #157, ADR #158 D3): per-day spend caps on the open path, the env defaults, the cap inbox item and the one-day raise.
// Fakes only: the memory spend store and the memory inbox store. No model, no network.
import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryInboxStore } from "../src/inbox/store";
import { GATES } from "../src/inbox/schema";
import { decideItem } from "../src/inbox/service";
import { memoryInsightStore } from "../src/insights/store";
import { isReasonId, REASONS } from "../src/reasons";
import { capInboxItem } from "../src/spend/cap-inbox";
import { spendCapsFromEnv } from "../src/spend/config";
import { dayCapMessage, openProjectBudget, type SpendDeps } from "../src/spend/project-budget";
import { memorySpendStore, type SpendStore } from "../src/spend/store";

const T0 = new Date("2026-11-18T09:00:00Z");
const NEXT_DAY = new Date("2026-11-19T00:00:00.000Z");
const FOUNDER = { projectUsd: 5, totalUsd: 50, dayProjectUsd: 1, dayTotalUsd: 10 };
const mk = (caps: SpendDeps["caps"] = FOUNDER, store: SpendStore = memorySpendStore(), at = { t: T0 }) => ({ store, at, deps: { store, clock: () => at.t, caps } as SpendDeps });
const open = (d: ReturnType<typeof mk>, runId: string, holdUsd = 0.75, projectId = "p1") => openProjectBudget(d.deps, { projectId, runKind: "report", runId, holdUsd });
const paid = (projectId: string, usd: number, at = T0) => ({ projectId, runKind: "report", runId: `old-${Math.random()}`, kind: "paid" as const, inputTokens: 0, outputTokens: 0, usd, at });

afterEach(() => vi.restoreAllMocks());

describe("reason ids and the inbox gate", () => {
  it("adds day_cap and total_day_cap as stop reasons, and day_cap as a gate", () => {
    expect(isReasonId("day_cap")).toBe(true);
    expect(isReasonId("total_day_cap")).toBe(true);
    expect(REASONS.filter((r) => r.id === "day_cap" || r.id === "total_day_cap").map((r) => r.kind)).toEqual(["stop", "stop"]);
    expect(GATES).toContain("day_cap");
  });
});

describe("day caps from the environment", () => {
  it("defaults to $1 per project and $10 overall per UTC day, next to the unchanged month caps", () => {
    expect(spendCapsFromEnv({})).toEqual({ projectUsd: 5, totalUsd: 50, dayProjectUsd: 1, dayTotalUsd: 10 });
    expect(spendCapsFromEnv({ SPEND_MAX_USD_DAY_PROJECT: "2.5", SPEND_MAX_USD_DAY_TOTAL: "20" })).toMatchObject({ dayProjectUsd: 2.5, dayTotalUsd: 20 });
  });
  it("keeps the default with a warning naming the variable, never its value", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(spendCapsFromEnv({ SPEND_MAX_USD_DAY_PROJECT: "lots", SPEND_MAX_USD_DAY_TOTAL: "-3" })).toMatchObject({ dayProjectUsd: 1, dayTotalUsd: 10 });
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines).toEqual(["SPEND_MAX_USD_DAY_PROJECT is not a number >= 0: default kept", "SPEND_MAX_USD_DAY_TOTAL is not a number >= 0: default kept"]);
  });
});

describe("openProjectBudget with day caps", () => {
  it("lets one $0.75 report through on a $1 day and refuses the second with day_cap and a plain message", async () => {
    const d = mk();
    const a = await open(d, "rep-1");
    expect(a.ok).toBe(true);
    const b = await open(d, "rep-2");
    expect(b).toMatchObject({ ok: false, reason: "day_cap" });
    if (!b.ok) expect(b.message).toBe("This project reached its $1.00 limit for today. Nothing more runs until 00:00 UTC unless the limit is raised.");
    if (a.ok) await a.close();
  });
  it("refuses with total_day_cap when all projects together reached $10 today", async () => {
    const d = mk();
    for (let i = 0; i < 10; i++) await d.store.append(paid(`q${i}`, 0.99));
    const r = await open(d, "rep-t", 0.2, "fresh");
    expect(r).toMatchObject({ ok: false, reason: "total_day_cap" });
    if (!r.ok) expect(r.message).toBe("Wisentry reached its overall limit of $10.00 for today. Nothing more runs until 00:00 UTC.");
  });
  it("a raise lifts only today's cap, so a second report fits, and it is gone the next UTC day", async () => {
    const d = mk();
    await d.store.append(paid("p1", 0.75));
    expect(await open(d, "rep-2")).toMatchObject({ ok: false, reason: "day_cap" });
    await d.store.raiseDay("p1", "2026-11-18", 1);
    const ok = await open(d, "rep-2");
    expect(ok.ok).toBe(true);
    if (ok.ok) { ok.budget.spend("paid", { usd: 0.75 }); await ok.close(); }
    d.at.t = NEXT_DAY; // 00:00 UTC: yesterday's spend and yesterday's raise no longer count
    const tomorrow = await open(d, "rep-3");
    expect(tomorrow.ok).toBe(true);
    if (tomorrow.ok) await tomorrow.close();
    expect(await open(d, "rep-4")).toMatchObject({ ok: true });
    expect(await open(d, "rep-5")).toMatchObject({ ok: false, reason: "day_cap", message: expect.stringContaining("$1.00 limit for today") });
  });
  it("the project day cap with its raise never goes above the total day cap, and the refusal names the total day cap (H21b)", async () => {
    const d = mk({ ...FOUNDER, dayTotalUsd: 1.5 });
    await d.store.raiseDay("p1", "2026-11-18", 5);
    await d.store.append(paid("p1", 0.9));
    const r = await open(d, "rep-x", 0.75);
    expect(r).toMatchObject({ ok: false, reason: "total_day_cap" });
    if (!r.ok) expect(r.message).toContain("overall limit of $1.50 for today");
  });
  it("uses a per-project day limit when one is set", async () => {
    const d = mk();
    await d.store.setDayLimit("p1", 2);
    const a = await open(d, "a"), b = await open(d, "b");
    expect([a.ok, b.ok]).toEqual([true, true]);
    expect(await open(d, "c")).toMatchObject({ ok: false, reason: "day_cap" });
  });
  it("leaves the month caps as they were: a month limit of 0 still stops the project (kill switch)", async () => {
    const d = mk();
    await d.store.setLimit("p1", 0);
    expect(await open(d, "k", 0.05)).toMatchObject({ ok: false, reason: "monthly_cap" });
  });
  it("caps built without day values apply no day cap, so nothing new is refused and the month reasons stay", async () => {
    const d = mk({ projectUsd: 5, totalUsd: 50 });
    await d.store.append(paid("p1", 3));
    expect(await open(d, "f")).toMatchObject({ ok: true });
    await d.store.append(paid("p1", 1.5));
    expect(await open(d, "g")).toMatchObject({ ok: false, reason: "monthly_cap" });
  });
  it("dayCapMessage names the limit and the UTC reset", () => {
    expect(dayCapMessage("day_cap", 2)).toBe("This project reached its $2.00 limit for today. Nothing more runs until 00:00 UTC unless the limit is raised.");
    expect(dayCapMessage("total_day_cap", 10)).toBe("Wisentry reached its overall limit of $10.00 for today. Nothing more runs until 00:00 UTC.");
  });
});

describe("cap inbox item", () => {
  it("keeps the month shape: raise $5 or wait at the project cap, wait only at the total cap", () => {
    expect(capInboxItem("monthly_cap", T0)).toEqual({ gate: "monthly_cap", runId: "cap-2026-11", detail: { reason: "monthly_cap", raiseUsd: 5 }, resume: { kind: "limit", actions: ["raise_limit", "wait"] } });
    expect(capInboxItem("total_cap", T0)).toEqual({ gate: "monthly_cap", runId: "cap-2026-11", detail: { reason: "total_cap", raiseUsd: 5 }, resume: { kind: "limit", actions: ["wait"] } });
  });
  it("a project day cap offers raise $1 or wait; the total day cap offers wait only; one item per UTC day", () => {
    expect(capInboxItem("day_cap", T0)).toEqual({ gate: "day_cap", runId: "cap-day-2026-11-18", detail: { reason: "day_cap", raiseUsd: 1 }, resume: { kind: "limit", actions: ["raise_limit", "wait"] } });
    expect(capInboxItem("total_day_cap", T0)).toEqual({ gate: "day_cap", runId: "cap-day-2026-11-18", detail: { reason: "total_day_cap" }, resume: { kind: "limit", actions: ["wait"] } });
  });
});

describe("deciding a day_cap item", () => {
  const rig = () => {
    const inbox = memoryInboxStore(), spend = memorySpendStore();
    const at = { t: T0 };
    const svc = { inbox, insights: memoryInsightStore(), spend, caps: FOUNDER, clock: () => at.t, resumeWorkflow: async () => { throw new Error("must not be called"); } };
    const item = async (reason: "day_cap" | "total_day_cap") => {
      const c = capInboxItem(reason, T0);
      return (await inbox.open({ projectId: "p1", runKind: "report", now: T0, ...c })).id;
    };
    return { inbox, spend, svc, at, item };
  };
  it("raise limit adds $1 to today only and changes no month limit", async () => {
    const r = rig();
    expect(await decideItem(r.svc, { projectId: "p1", userId: "u", id: await r.item("day_cap"), action: "raise_limit" })).toEqual({ ok: true, status: "approved" });
    expect(await r.spend.dayLimit("p1", "2026-11-18")).toEqual({ raiseUsd: 1 });
    expect(await r.spend.dayLimit("p1", "2026-11-19")).toEqual({ raiseUsd: 0 });
    expect(await r.spend.limit("p1")).toBeUndefined();
  });
  it("wait changes nothing, and the total day item refuses raise limit", async () => {
    const r = rig();
    const id = await r.item("total_day_cap");
    expect(await decideItem(r.svc, { projectId: "p1", userId: "u", id, action: "raise_limit" })).toEqual({ ok: false, error: "bad_action" });
    expect(await decideItem(r.svc, { projectId: "p1", userId: "u", id, action: "wait" })).toEqual({ ok: true, status: "declined" });
    expect(await r.spend.dayLimit("p1", "2026-11-18")).toEqual({ raiseUsd: 0 });
  });
});
