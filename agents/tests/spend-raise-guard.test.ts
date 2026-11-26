// H21d: "raise limit" is offered and accepted only when the project day cap is what binds. At an overall cap (the $10 day cap or the
// overall month cap) wait is the only action, also for stale or legacy cap items that still list raise_limit.
// Fakes only: memory spend, inbox and insight stores. No model, no network.
import { afterEach, describe, expect, it, vi } from "vitest";
import { decideItem } from "../src/inbox/service";
import { memoryInboxStore } from "../src/inbox/store";
import { memoryInsightStore } from "../src/insights/store";
import { CAP_RUN_KIND, openCapItem } from "../src/spend/cap-inbox";
import { memorySpendStore, type SpendStore } from "../src/spend/store";
import { readSpendUsage } from "../src/spend/usage";

const T0 = new Date("2026-11-18T09:00:00Z");
const DAY = "2026-11-18";
const CAPS = { projectUsd: 5, totalUsd: 50, dayProjectUsd: 1, dayTotalUsd: 10 };
const paid = (projectId: string, usd: number, at = T0) => ({ projectId, runKind: "report", runId: `r-${Math.random()}`, kind: "paid" as const, inputTokens: 0, outputTokens: 0, usd, at });
const EARLIER = new Date("2026-11-02T09:00:00Z"); // this month, not today
const mk = (store: SpendStore = memorySpendStore()) => {
  const inbox = memoryInboxStore();
  const svc = { inbox, insights: memoryInsightStore(), spend: store, caps: CAPS, clock: () => T0, resumeWorkflow: async () => { throw new Error("must not be called"); } };
  return { store, inbox, caps: CAPS, clock: () => T0, svc };
};
type Rig = ReturnType<typeof mk>;
/** A day item as an older build could have left it: raise_limit listed whatever the reason. */
const legacyDayItem = async (d: Rig, detail: Record<string, string | number>, runId = `cap-day-${DAY}`) =>
  (await d.inbox.open({ projectId: "p1", runKind: CAP_RUN_KIND, runId, now: T0, gate: "day_cap", detail, resume: { kind: "limit", actions: ["raise_limit", "wait"] } })).id;
const decide = (d: Rig, id: string, action: "raise_limit" | "wait") => decideItem(d.svc, { projectId: "p1", userId: "u", id, action });
const raised = async (d: Rig) => (await d.store.dayLimit("p1", DAY)).raiseUsd;
afterEach(() => vi.restoreAllMocks());

describe("Usage offers raise_limit only when the project day cap binds (H21d)", () => {
  it("a day_cap item at the project cap still offers raise or wait", async () => {
    const d = mk();
    await d.store.append(paid("p1", 1));
    await openCapItem(d.inbox, "p1", "day_cap", T0);
    expect((await readSpendUsage(d, "p1")).capItem?.actions).toEqual(["raise_limit", "wait"]);
  });
  it("a stale day_cap item once the overall day cap is reached: wait only", async () => {
    const d = mk();
    await d.store.append(paid("p1", 1));
    await openCapItem(d.inbox, "p1", "day_cap", T0);
    await d.store.append(paid("p2", 9));
    const u = await readSpendUsage(d, "p1");
    expect(u.state).toBe("total_cap");
    expect(u.capItem?.actions).toEqual(["wait"]);
  });
  it("equal room left on both day caps: the overall cap binds, wait only", async () => {
    const d = mk();
    await d.store.append(paid("p1", 0.5));
    await d.store.append(paid("p2", 9)); // project $0.50 left of $1, all projects $0.50 left of $10
    await openCapItem(d.inbox, "p1", "day_cap", T0);
    const u = await readSpendUsage(d, "p1");
    expect(u.state).toBe("total_cap");
    expect(u.capItem?.actions).toEqual(["wait"]);
  });
  it("a legacy item with no reason that lists raise_limit: wait only", async () => {
    const d = mk();
    await d.store.append(paid("p1", 1));
    await legacyDayItem(d, { raiseUsd: 1 });
    expect((await readSpendUsage(d, "p1")).capItem?.actions).toEqual(["wait"]);
  });
  it("a total_day_cap item that lists raise_limit: wait only", async () => {
    const d = mk();
    await d.store.append(paid("p2", 10));
    await legacyDayItem(d, { reason: "total_day_cap" });
    expect((await readSpendUsage(d, "p1")).capItem?.actions).toEqual(["wait"]);
  });
  it("the overall month cap is reached (total_cap): wait only", async () => {
    const d = mk();
    await d.store.append(paid("p2", 49, EARLIER));
    await d.store.append(paid("p1", 1));
    await openCapItem(d.inbox, "p1", "day_cap", T0);
    expect((await readSpendUsage(d, "p1")).capItem?.actions).toEqual(["wait"]);
  });
  it("the project month cap is reached as well: a day raise cannot help, wait only", async () => {
    const d = mk();
    await d.store.append(paid("p1", 4, EARLIER));
    await d.store.append(paid("p1", 1));
    await openCapItem(d.inbox, "p1", "day_cap", T0);
    expect((await readSpendUsage(d, "p1")).capItem?.actions).toEqual(["wait"]);
  });
});

describe("answering raise_limit is refused unless the project day cap binds (H21d)", () => {
  it("a day_cap item at the project cap is raised by $1 for today", async () => {
    const d = mk();
    await d.store.append(paid("p1", 1));
    await openCapItem(d.inbox, "p1", "day_cap", T0);
    const id = (await d.inbox.list("p1", "open"))[0]!.id;
    expect(await decide(d, id, "raise_limit")).toEqual({ ok: true, status: "approved" });
    expect(await raised(d)).toBe(1);
  });
  it("a stale day_cap item after the overall day cap is reached: refused, nothing raised, the item stays open for wait", async () => {
    const d = mk();
    await d.store.append(paid("p1", 1));
    await openCapItem(d.inbox, "p1", "day_cap", T0);
    await d.store.append(paid("p2", 9));
    const id = (await d.inbox.list("p1", "open"))[0]!.id;
    expect(await decide(d, id, "raise_limit")).toEqual({ ok: false, error: "bad_action" });
    expect(await raised(d)).toBe(0);
    expect((await d.inbox.get("p1", id))?.status).toBe("open");
    expect(await decide(d, id, "wait")).toEqual({ ok: true, status: "declined" });
  });
  it("a legacy day item with no reason: refused", async () => {
    const d = mk();
    await d.store.append(paid("p1", 1));
    const id = await legacyDayItem(d, { raiseUsd: 1 });
    expect(await decide(d, id, "raise_limit")).toEqual({ ok: false, error: "bad_action" });
    expect(await raised(d)).toBe(0);
  });
  it("a total_day_cap item that lists raise_limit: refused", async () => {
    const d = mk();
    await d.store.append(paid("p2", 10));
    const id = await legacyDayItem(d, { reason: "total_day_cap" });
    expect(await decide(d, id, "raise_limit")).toEqual({ ok: false, error: "bad_action" });
    expect(await raised(d)).toBe(0);
  });
  it("a day_cap item of another day: refused, a raise is for the day it was refused", async () => {
    const d = mk();
    await d.store.append(paid("p1", 1));
    const id = await legacyDayItem(d, { reason: "day_cap", raiseUsd: 1 }, "cap-day-2026-11-17");
    expect(await decide(d, id, "raise_limit")).toEqual({ ok: false, error: "bad_action" });
    expect(await raised(d)).toBe(0);
  });
  it("a month item for the overall month cap that lists raise_limit: refused, the project limit is unchanged", async () => {
    const d = mk();
    const id = (await d.inbox.open({ projectId: "p1", runKind: CAP_RUN_KIND, runId: "cap-2026-11", now: T0, gate: "monthly_cap", detail: { reason: "total_cap", raiseUsd: 5 }, resume: { kind: "limit", actions: ["raise_limit", "wait"] } })).id;
    expect(await decide(d, id, "raise_limit")).toEqual({ ok: false, error: "bad_action" });
    expect(await d.store.limit("p1")).toBeUndefined();
  });
  it("a store that fails while checking is logged by class only and the item stays open", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = { ...memorySpendStore(), totalDaySpend: async () => { throw new Error("down for founder@example.com"); } };
    const d = mk(bad);
    await openCapItem(d.inbox, "p1", "day_cap", T0);
    const id = (await d.inbox.list("p1", "open"))[0]!.id;
    expect(await decide(d, id, "raise_limit")).toEqual({ ok: false, error: "failed" });
    expect((await d.inbox.get("p1", id))?.status).toBe("open");
    expect([...err.mock.calls, ...warn.mock.calls].flat().map(String).join("\n")).not.toContain("example.com");
  });
});
