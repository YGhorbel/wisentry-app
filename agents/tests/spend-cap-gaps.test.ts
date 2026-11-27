// H21: spend-cap follow-ups to H20. Every run refused by a cap opens the cap inbox item through its spend deps, and a run stopped mid-way
// names the cap that binds (day_cap, total_day_cap or monthly_cap). Fakes only: memory spend and inbox stores. No model, no network.
import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryInboxStore, type InboxStore } from "../src/inbox/store";
import { CAP_RUN_KIND } from "../src/spend/cap-inbox";
import { charged } from "../src/spend/charge";
import { openProjectBudget, type SpendDeps } from "../src/spend/project-budget";
import { memorySpendStore, type SpendStore } from "../src/spend/store";

const T0 = new Date("2026-11-18T09:00:00Z");
const FOUNDER = { projectUsd: 5, totalUsd: 50, dayProjectUsd: 1, dayTotalUsd: 10 };
const mk = (caps: SpendDeps["caps"] = FOUNDER, inbox: InboxStore | undefined = memoryInboxStore()) => {
  const store: SpendStore = memorySpendStore();
  return { store, inbox: inbox!, deps: { store, clock: () => T0, caps, ...(inbox ? { inbox } : {}) } as SpendDeps };
};
const open = (d: ReturnType<typeof mk>, runKind: string, runId: string, holdUsd = 0.75, projectId = "p1") => openProjectBudget(d.deps, { projectId, runKind, runId, holdUsd });
const paid = (projectId: string, usd: number) => ({ projectId, runKind: "report", runId: `old-${Math.random()}`, kind: "paid" as const, inputTokens: 0, outputTokens: 0, usd, at: T0 });
const items = async (d: ReturnType<typeof mk>, projectId = "p1") => (await d.inbox.list(projectId)).filter((i) => i.status === "open");

afterEach(() => vi.restoreAllMocks());

describe("a refused run opens the cap inbox item (H21)", () => {
  it("a project day cap opens one day_cap item offering raise or wait, for that project and UTC day", async () => {
    const d = mk();
    await d.store.append(paid("p1", 0.9));
    expect(await open(d, "insight_segments", "r1")).toMatchObject({ ok: false, reason: "day_cap" });
    const open1 = await items(d);
    expect(open1).toHaveLength(1);
    expect(open1[0]).toMatchObject({ gate: "day_cap", runKind: CAP_RUN_KIND, runId: "cap-day-2026-11-18", detail: { reason: "day_cap", raiseUsd: 1 }, resume: { kind: "limit", actions: ["raise_limit", "wait"] } });
  });
  it("the overall day cap offers wait only", async () => {
    const d = mk();
    await d.store.append(paid("other", 9.9));
    expect(await open(d, "listener", "r1")).toMatchObject({ ok: false, reason: "total_day_cap" });
    expect((await items(d)).map((i) => [i.gate, i.resume.actions])).toEqual([["day_cap", ["wait"]]]);
  });
  it("a month cap opens the monthly_cap item, as the report path did", async () => {
    const d = mk({ projectUsd: 0, totalUsd: 50 });
    expect(await open(d, "monitor", "r1")).toMatchObject({ ok: false, reason: "monthly_cap" });
    expect((await items(d)).map((i) => [i.gate, i.runId, i.resume.actions])).toEqual([["monthly_cap", "cap-2026-11", ["raise_limit", "wait"]]]);
  });
  it("refusals from different kinds of run share one item per project and period, so one answer covers them all", async () => {
    const d = mk();
    await d.store.append(paid("p1", 0.9));
    for (const kind of ["report", "insight_segments", "listener", "monitor", "enrich"]) await open(d, kind, `r-${kind}`);
    expect(await items(d)).toHaveLength(1);
    await open(d, "report", "r-other", 0.75, "p2"); // another project is not refused: no item for it
    expect(await items(d, "p2")).toHaveLength(0);
  });
  it("a run inside its caps opens nothing", async () => {
    const d = mk();
    const pb = await open(d, "listener", "r1");
    expect(pb.ok).toBe(true);
    expect(await items(d)).toHaveLength(0);
  });
  it("an inbox that fails is logged by class only and the refusal stands", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = { ...memoryInboxStore(), open: async () => { throw new Error("db down for founder@example.com"); } } as InboxStore;
    const d = mk(FOUNDER, broken);
    await d.store.append(paid("p1", 0.9));
    expect(await open(d, "listener", "r1")).toMatchObject({ ok: false, reason: "day_cap" });
    const logged = [...err.mock.calls, ...warn.mock.calls].map((c) => c.map(String).join(" ")).join("\n");
    expect(logged).not.toContain("founder@example.com");
  });
  it("spend deps without an inbox refuse as before and open nothing", async () => {
    const d = mk(FOUNDER, undefined);
    await d.store.append(paid("p1", 0.9));
    expect(await open(d, "listener", "r1")).toMatchObject({ ok: false, reason: "day_cap" });
  });
});

describe("a run stopped mid-way names the cap that binds (H21)", () => {
  const overHold = (pb: Awaited<ReturnType<typeof openProjectBudget>>) => {
    if (!pb.ok) throw new Error("expected an open budget");
    expect(pb.stopReason()).toBeUndefined(); // not stopped yet
    expect(pb.budget.quote("paid", { usd: 10 })).toBe(false);
    return pb;
  };
  it("the project day cap binds first: day_cap", async () => {
    const d = mk();
    expect(overHold(await open(d, "listener", "r1", 0.5)).stopReason()).toBe("day_cap");
  });
  it("the overall day cap binds first: total_day_cap", async () => {
    const d = mk();
    await d.store.append(paid("other", 9.2));
    expect(overHold(await open(d, "listener", "r1", 0.5)).stopReason()).toBe("total_day_cap");
  });
  it("equal room left on both day caps: total_day_cap, because a raise cannot help (H21d)", async () => {
    const d = mk();
    await d.store.append(paid("other", 9)); // all projects: $1 left of $10; this project: $1 left of $1
    expect(overHold(await open(d, "listener", "r1", 0.5)).stopReason()).toBe("total_day_cap");
  });
  it("equal room on the project day cap and a month cap keeps day_cap first (H21d leaves that order)", async () => {
    const d = mk({ projectUsd: 1, totalUsd: 50, dayProjectUsd: 1, dayTotalUsd: 10 });
    expect(overHold(await open(d, "listener", "r1", 0.5)).stopReason()).toBe("day_cap");
  });
  it("the month cap binds first: monthly_cap is kept", async () => {
    const d = mk({ projectUsd: 1.2, totalUsd: 50, dayProjectUsd: 3, dayTotalUsd: 10 });
    await d.store.append({ ...paid("p1", 0.6), at: new Date("2026-11-02T09:00:00Z") });
    expect(overHold(await open(d, "listener", "r1", 0.5)).stopReason()).toBe("monthly_cap");
  });
  it("the overall month cap binds first: monthly_cap", async () => {
    const d = mk({ projectUsd: 5, totalUsd: 1, dayProjectUsd: 3, dayTotalUsd: 10 });
    expect(overHold(await open(d, "listener", "r1", 0.5)).stopReason()).toBe("monthly_cap");
  });
  it("caps without day values keep monthly_cap", async () => {
    const d = mk({ projectUsd: 5, totalUsd: 50 });
    expect(overHold(await open(d, "listener", "r1", 0.5)).stopReason()).toBe("monthly_cap");
  });
  it("a single charged call that does not fit its hold names the day cap when that binds", async () => {
    const d = mk();
    let called = 0;
    const r = await charged(d.deps, { projectId: "p1", runKind: "brief", holdUsd: 0.000001, estimate: { inputTokens: 10_000, outputTokens: 1_000 }, modelId: "bedrock/deepseek.v3.2" }, async () => { called++; return 1; }, () => undefined);
    expect(r).toEqual({ ok: false, reason: "day_cap" });
    expect(called).toBe(0);
  });
});

describe("production spend deps carry the inbox (H21)", () => {
  it("spendDepsFrom passes the inbox through, and leaves it out when none is given", async () => {
    const { spendDepsFrom } = await import("../src/spend/config");
    const inbox = memoryInboxStore();
    expect(spendDepsFrom(memorySpendStore(), {}, "bedrock/deepseek.v3.2", inbox).inbox).toBe(inbox);
    expect("inbox" in spendDepsFrom(memorySpendStore(), {})).toBe(false);
  });
});
