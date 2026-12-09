// Linkup day caps (founder decision 2026-11-19, #192 Q5 on #205): Linkup dollars only, $1 per project and $10 across all projects per
// UTC day, on top of the shared day caps (H20) and never lifted by a day raise or a project override. Fakes only: the memory spend
// store, the memory inbox store and a fake Linkup transport. No model, no network.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLinkupClient, type Transport } from "../src/linkup/client";
import { linkupEstimate } from "../src/linkup/prices";
import { createBudget, DEFAULT_BUDGET } from "../src/listener/budget";
import { memoryInboxStore } from "../src/inbox/store";
import { isReasonId, REASONS } from "../src/reasons";
import { capInboxItem } from "../src/spend/cap-inbox";
import { linkupCapsFromEnv, spendCapsFromEnv, spendDepsFrom } from "../src/spend/config";
import { isCapReason, linkupDayCapMessage, openProjectBudget, type SpendDeps } from "../src/spend/project-budget";
import { raiseAllowed } from "../src/spend/raise-guard";
import { memorySpendStore, type SpendStore } from "../src/spend/store";

const T0 = new Date("2026-11-18T09:00:00Z");
const MONTH_ONLY = { projectUsd: 5, totalUsd: 50 }; // the shared day caps left out, so only the Linkup caps can bind on the day
const LINKUP = { dayProjectUsd: 1, dayTotalUsd: 10 };
/** `linkupCaps: null` leaves the Linkup caps out (undefined would take the default). */
const mk = (caps: SpendDeps["caps"] = MONTH_ONLY, linkupCaps: SpendDeps["linkupCaps"] | null = LINKUP, store: SpendStore = memorySpendStore()) => {
  const inbox = memoryInboxStore();
  return { store, inbox, deps: { store, clock: () => T0, caps, ...(linkupCaps ? { linkupCaps } : {}), inbox } as SpendDeps };
};
const open = (d: ReturnType<typeof mk>, runId: string, o: { holdUsd?: number; projectId?: string; linkup?: boolean } = {}) =>
  openProjectBudget(d.deps, { projectId: o.projectId ?? "p1", runKind: "listener", runId, holdUsd: o.holdUsd ?? 0.5, linkup: o.linkup ?? true });
const linkupSpent = (projectId: string, usd: number) => ({ projectId, runKind: "listener", runId: `old-${Math.random()}`, kind: "paid" as const, vendor: "linkup" as const, inputTokens: 0, outputTokens: 0, usd, at: T0 });
const ok = <T extends { ok: boolean }>(pb: T): Extract<T, { ok: true }> => { if (!pb.ok) throw new Error("refused"); return pb as Extract<T, { ok: true }>; };

afterEach(() => vi.restoreAllMocks());

describe("Linkup day caps from the environment", () => {
  it("defaults to $1 per project and $10 overall per UTC day, and reads overrides", () => {
    expect(linkupCapsFromEnv({})).toEqual({ dayProjectUsd: 1, dayTotalUsd: 10 });
    expect(linkupCapsFromEnv({ LINKUP_MAX_USD_DAY_PROJECT: "0.5", LINKUP_MAX_USD_DAY_TOTAL: "4" })).toEqual({ dayProjectUsd: 0.5, dayTotalUsd: 4 });
  });
  it("keeps the default with a warning naming the variable, never its value", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(linkupCapsFromEnv({ LINKUP_MAX_USD_DAY_PROJECT: "lots", LINKUP_MAX_USD_DAY_TOTAL: "-3" })).toEqual({ dayProjectUsd: 1, dayTotalUsd: 10 });
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => l.includes("LINKUP_MAX_USD_DAY_PROJECT"))).toBe(true);
    expect(lines.some((l) => l.includes("LINKUP_MAX_USD_DAY_TOTAL"))).toBe(true);
    expect(lines.join(" ")).not.toMatch(/lots|-3/);
  });
  it("production spend deps carry the Linkup caps; the shared caps are unchanged", () => {
    const d = spendDepsFrom(memorySpendStore(), {});
    expect(d.linkupCaps).toEqual({ dayProjectUsd: 1, dayTotalUsd: 10 });
    expect(spendCapsFromEnv({})).toEqual({ projectUsd: 5, totalUsd: 50, dayProjectUsd: 1, dayTotalUsd: 10 });
  });
});

describe("reason ids, messages and the cap item", () => {
  it("adds linkup_day_cap and linkup_total_day_cap as stop reasons that cancel a run", () => {
    for (const id of ["linkup_day_cap", "linkup_total_day_cap"]) {
      expect(isReasonId(id)).toBe(true);
      expect(REASONS.find((r) => r.id === id)?.kind).toBe("stop");
      expect(isCapReason(id)).toBe(true);
    }
  });
  it("says which Linkup limit was reached and when it resets", () => {
    expect(linkupDayCapMessage("linkup_day_cap", 1)).toBe("This project reached its $1.00 Linkup limit for today. No Linkup searches or page reads run until 00:00 UTC.");
    expect(linkupDayCapMessage("linkup_total_day_cap", 10)).toBe("Wisentry reached its overall Linkup limit of $10.00 for today. No Linkup searches or page reads run until 00:00 UTC.");
  });
  it("opens a day item of its own, wait only, that a raise cannot answer", async () => {
    const item = capInboxItem("linkup_day_cap", T0);
    expect(item).toMatchObject({ gate: "day_cap", runId: "cap-linkup-day-2026-11-18", detail: { reason: "linkup_day_cap" }, resume: { kind: "limit", actions: ["wait"] } });
    expect(capInboxItem("linkup_total_day_cap", T0).resume.actions).toEqual(["wait"]);
    const caps = { ...MONTH_ONLY, dayProjectUsd: 1, dayTotalUsd: 10 };
    expect(await raiseAllowed(memorySpendStore(), caps, { ...item, projectId: "p1" }, T0)).toBe(false);
  });
});

describe("tagging Linkup dollars", () => {
  it("tags every Linkup op, and nothing else", () => {
    expect(linkupEstimate(0.005, "search_standard")).toEqual({ usd: 0.005, vendor: "linkup" });
    expect(linkupEstimate(0.01, "fetch_pro_js")).toEqual({ usd: 0.01, vendor: "linkup" });
    expect(linkupEstimate(0.02, "engine_openai")).toEqual({ usd: 0.02 });
  });
});

describe("the memory store grants Linkup room with the hold", () => {
  const hold = (store: SpendStore, runId: string, usd: number, projectId = "p1", linkup = { projectDayCapUsd: 1, totalDayCapUsd: 10 }) =>
    store.hold({ runId, projectId, usd, day: "2026-11-18", projectDayCapUsd: Infinity, totalDayCapUsd: Infinity, month: "2026-11", projectCapUsd: 5, totalCapUsd: 50, now: T0, ttlMs: 3_600_000, linkup });
  it("grants the whole hold while there is room", async () => {
    expect(await hold(memorySpendStore(), "r1", 0.5)).toEqual({ ok: true, linkup: { usd: 0.5, reason: "linkup_day_cap" } });
  });
  it("counts today's Linkup spend and live Linkup grants, not other paid spend", async () => {
    const s = memorySpendStore();
    await s.append(linkupSpent("p1", 0.3));
    await s.append({ ...linkupSpent("p1", 3), vendor: undefined }); // a visibility engine call: paid, not Linkup
    await hold(s, "r1", 0.5);
    expect(await hold(s, "r2", 0.5)).toEqual({ ok: true, linkup: { usd: 0.2, reason: "linkup_day_cap" } });
    expect(await hold(s, "r3", 0.5)).toEqual({ ok: true, linkup: { usd: 0, reason: "linkup_day_cap" } });
    await s.release("r1");
    expect(await hold(s, "r4", 0.5)).toMatchObject({ linkup: { usd: 0.5 } });
  });
  it("names the overall Linkup cap when it has less room, or the same", async () => {
    const s = memorySpendStore();
    await s.append(linkupSpent("other", 9.9));
    expect(await hold(s, "r1", 0.5)).toEqual({ ok: true, linkup: { usd: 0.1, reason: "linkup_total_day_cap" } });
    expect(await hold(memorySpendStore(), "r2", 0.5, "p1", { projectDayCapUsd: 10, totalDayCapUsd: 10 })).toMatchObject({ linkup: { reason: "linkup_total_day_cap" } });
  });
  it("a hold without Linkup caps answers as before", async () => {
    const s = memorySpendStore();
    expect(await s.hold({ runId: "r1", projectId: "p1", usd: 0.5, day: "2026-11-18", projectDayCapUsd: 1, totalDayCapUsd: 10, month: "2026-11", projectCapUsd: 5, totalCapUsd: 50, now: T0, ttlMs: 3_600_000 })).toEqual({ ok: true });
  });
});

describe("a run at a Linkup day cap", () => {
  it("refuses the Linkup quote at the project cap, records the reason, the event and a wait-only item", async () => {
    const d = mk();
    await d.store.append(linkupSpent("p1", 0.99));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pb = ok(await open(d, "r1"));
    expect(pb.budget.quote("paid", { usd: 0.005, vendor: "linkup" })).toBe(true);
    pb.budget.spend("paid", { usd: 0.005, vendor: "linkup" });
    expect(pb.budget.quote("paid", { usd: 0.01, vendor: "linkup" })).toBe(false);
    expect(pb.capped()).toBe(true);
    expect(pb.stopReason()).toBe("linkup_day_cap");
    await pb.close();
    expect((await d.inbox.list("p1")).map((i) => [i.gate, i.runId, i.detail.reason, i.resume.actions])).toEqual([["day_cap", "cap-linkup-day-2026-11-18", "linkup_day_cap", ["wait"]]]);
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines.filter((l) => l.includes("spend.linkup_capped"))).toEqual([JSON.stringify({ level: "warn", step: "spend.linkup_capped", reason: "linkup_day_cap" })]);
    expect((await d.store.events("p1")).filter((e) => e.runId === "r1")).toMatchObject([{ kind: "paid", vendor: "linkup", usd: 0.005 }]);
  });
  it("records the cap event once per run, however many quotes are refused", async () => {
    const d = mk();
    await d.store.append(linkupSpent("p1", 1));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pb = ok(await open(d, "r1"));
    for (let i = 0; i < 3; i++) expect(pb.budget.quote("paid", { usd: 0.001, vendor: "linkup" })).toBe(false);
    await pb.close();
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("spend.linkup_capped"))).toHaveLength(1);
    expect(await d.inbox.list("p1")).toHaveLength(1);
  });
  it("refuses at the overall Linkup cap with linkup_total_day_cap", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = mk();
    await d.store.append(linkupSpent("other", 10));
    const pb = ok(await open(d, "r1"));
    expect(pb.budget.quote("paid", { usd: 0.001, vendor: "linkup" })).toBe(false);
    expect(pb.stopReason()).toBe("linkup_total_day_cap");
    await pb.close();
    expect((await d.inbox.list("p1")).map((i) => i.detail.reason)).toEqual(["linkup_total_day_cap"]);
  });
  it("a day raise or a project day override does not lift the Linkup cap", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = mk({ ...MONTH_ONLY, dayProjectUsd: 1, dayTotalUsd: 10 });
    await d.store.append(linkupSpent("p1", 1));
    await d.store.raiseDay("p1", "2026-11-18", 1);
    await d.store.setDayLimit("p1", 5);
    const pb = ok(await open(d, "r1"));
    expect(pb.budget.quote("paid", { usd: 0.001, vendor: "linkup" })).toBe(false);
    expect(pb.stopReason()).toBe("linkup_day_cap");
    await pb.close();
  });
  it("other paid spend and model calls still fit inside the hold", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = mk();
    await d.store.append(linkupSpent("p1", 1));
    const pb = ok(await open(d, "r1"));
    expect(pb.budget.quote("paid", { usd: 0.05 })).toBe(true);
    expect(pb.budget.quote("model", { usd: 0.05 })).toBe(true);
    expect(pb.capped()).toBe(false);
    await pb.close();
  });
  it("fails closed: a run that did not ask for Linkup room gets none", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = mk();
    const pb = ok(await open(d, "r1", { linkup: false }));
    expect(pb.budget.quote("paid", { usd: 0.001, vendor: "linkup" })).toBe(false);
    expect(isCapReason(pb.stopReason())).toBe(true);
    await pb.close();
  });
  it("without Linkup caps (callers built before them) nothing changes", async () => {
    const d = mk(MONTH_ONLY, null);
    expect(d.deps.linkupCaps).toBeUndefined();
    await d.store.append(linkupSpent("p1", 3));
    const pb = ok(await open(d, "r1"));
    expect(pb.budget.quote("paid", { usd: 0.4, vendor: "linkup" })).toBe(true);
    await pb.close();
  });
});

describe("the Linkup client under a capped budget", () => {
  it("sends nothing once the cap is reached, and the pro retry is never paid for or sent", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = mk();
    await d.store.append(linkupSpent("p1", 0.995));
    const pb = ok(await open(d, "r1"));
    const budget = createBudget({ ...DEFAULT_BUDGET }, undefined, pb.budget);
    const sent: string[] = [];
    const transport: Transport = async (url) => { sent.push(new URL(url).pathname); return { status: 200, json: async () => ({ results: [], markdown: "x" }) }; };
    const client = createLinkupClient({ key: "k_test", transport, minIntervalMs: 0 });
    const pay = (usd: number, op: string) => { const e = linkupEstimate(usd, op); if (!budget.quote("paid", e)) return false; budget.spend("paid", e); return true; };
    await client.search({ q: "budget app", depth: "standard", outputType: "searchResults" } as never, pay);
    await expect(client.fetch({ url: "https://acme.com", mode: "pro", renderJs: true }, pay)).rejects.toThrow();
    await expect(client.search({ q: "again", depth: "standard", outputType: "searchResults" } as never, pay)).rejects.toThrow();
    expect(sent).toEqual(["/v1/search"]);
    expect(pb.stopReason()).toBe("linkup_day_cap");
    await pb.close();
  });
});
