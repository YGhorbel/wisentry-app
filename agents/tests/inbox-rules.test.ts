import { describe, expect, it, vi } from "vitest";
import { createInboxRoutes } from "../src/inbox/routes";
import type { GatePayload } from "../src/inbox/schema";
import { memoryInboxStore } from "../src/inbox/store";
import { memoryInsightStore } from "../src/insights/store";
import { memorySpendStore, type SpendStore } from "../src/spend/store";

/**
 * #177 item 4: rules for the approval inbox, on the agents side.
 * One item per answer (no approve-all), decided items stay listed with who answered, and an open quote carries its cost and the day's room.
 */
const token = "t".repeat(32);
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const T0 = new Date("2026-11-16T10:00:00Z");
type Caps = { projectUsd: number; totalUsd: number; dayProjectUsd?: number; dayTotalUsd?: number };

function mk(opts: { caps?: Caps; spend?: SpendStore } = {}) {
  const inbox = memoryInboxStore(), spend = opts.spend ?? memorySpendStore();
  const resumeWorkflow = vi.fn(async () => {});
  const routes = createInboxRoutes({ svc: { inbox, insights: memoryInsightStore(), spend, caps: opts.caps ?? { projectUsd: 5, totalUsd: 50, dayProjectUsd: 1, dayTotalUsd: 10 }, clock: () => T0, resumeWorkflow }, internalToken: token, startExplore: async () => ({ started: true, status: "suspended" }) }) as unknown as Route[];
  const call = async (method: string, path: string, o: { body?: unknown; id?: string; user?: string } = {}) => {
    const h = new Headers({ authorization: `Bearer ${token}`, "x-wisentry-user": o.user ?? "alice", "x-wisentry-project": "proj-a" });
    const c = { req: { url: `http://x${path}`, header: (n: string) => h.get(n) ?? undefined, param: () => o.id, json: async () => o.body }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
    const route = routes.find((r) => r.method === method && r.path === (method === "POST" && o.id !== undefined ? "/inbox/:id/decide" : path));
    if (!route) return { status: 404, body: null };
    const res = await route.handler(c);
    return { status: res.status, body: await res.json() };
  };
  const open = async (p: GatePayload, runKind = "insight_explore") => (await inbox.open({ projectId: "proj-a", runKind, runId: `r-${Math.random()}`, now: T0, ...p })).id;
  const list = async (user?: string) => (await call("GET", "/inbox", { user })).body.items as Array<Record<string, unknown>>;
  return { inbox, spend, resumeWorkflow, call, open, list, routes };
}

const quote = (detail: Record<string, string | number | boolean | null>): GatePayload => ({ gate: "quote", detail, resume: { kind: "workflow", workflowId: "insightExplore", runId: "wf-1", stepId: "quote", actions: ["approve", "decline"] } });
const ALERT: GatePayload = { gate: "alert", detail: { rule: "price_drop" }, resume: { kind: "none", actions: ["acknowledge", "dismiss"] } };

describe("no approve-all: one item per answer", () => {
  it("a decide body that names more items is refused and nothing is decided", async () => {
    const m = mk(); const a = await m.open(quote({ usd: 0.3 })); const b = await m.open(quote({ usd: 0.2 }));
    expect((await m.call("POST", `/inbox/${a}/decide`, { id: a, body: { action: "approve", ids: [a, b] } })).status).toBe(400);
    expect((await m.call("POST", `/inbox/${a}/decide`, { id: a, body: [{ action: "approve" }, { action: "approve" }] })).status).toBe(400);
    expect((await m.call("POST", `/inbox/${a},${b}/decide`, { id: `${a},${b}`, body: { action: "approve" } })).status).toBe(400);
    expect((await m.call("POST", `/inbox/*/decide`, { id: "*", body: { action: "approve" } })).status).toBe(400);
    expect(m.resumeWorkflow).not.toHaveBeenCalled();
    expect((await m.list()).every((i) => i.status === "open")).toBe(true);
  });
  it("there is no bulk route: only GET /inbox, POST /inbox/:id/decide and POST /insights/explore are registered", () => {
    const m = mk();
    expect(m.routes.map((r) => `${r.method} ${r.path}`).sort()).toEqual(["GET /inbox", "POST /insights/explore", "POST /inbox/:id/decide"].sort());
  });
});

describe("decided items are kept and say who answered", () => {
  it("an approved and a declined item stay listed, with who decided and when", async () => {
    const m = mk(); const a = await m.open(quote({ usd: 0.3 })); const b = await m.open(ALERT, "monitor_alert");
    expect((await m.call("POST", `/inbox/${a}/decide`, { id: a, body: { action: "approve" } })).status).toBe(200);
    expect((await m.call("POST", `/inbox/${b}/decide`, { id: b, body: { action: "dismiss" } })).status).toBe(200);
    const items = await m.list();
    expect(items).toHaveLength(2);
    expect(items.find((i) => i.id === a)).toMatchObject({ status: "approved", decidedBy: "you", decidedAt: T0.toISOString() });
    expect(items.find((i) => i.id === b)).toMatchObject({ status: "declined", decidedBy: "you" });
  });
  it("another person on the project reads someone_else, never the raw user id", async () => {
    const m = mk(); const a = await m.open(quote({ usd: 0.3 }));
    await m.call("POST", `/inbox/${a}/decide`, { id: a, body: { action: "decline" } });
    const [item] = await m.list("bob");
    expect(item.decidedBy).toBe("someone_else");
    expect(JSON.stringify(item)).not.toContain("alice");
  });
  it("an item Wisentry closed itself (expired, or replaced by the system) reads wisentry", async () => {
    const m = mk(); const a = await m.open(quote({ usd: 0.3 })); const b = await m.open(quote({ usd: 0.1 }));
    await m.inbox.decide("proj-a", b, "cancelled", "system", T0);
    await m.inbox.expireDue(new Date(T0.getTime() + 8 * 24 * 3600_000));
    const items = await m.list();
    expect(items.find((i) => i.id === a)).toMatchObject({ status: "expired", decidedBy: "wisentry" });
    expect(items.find((i) => i.id === b)).toMatchObject({ status: "cancelled", decidedBy: "wisentry" });
  });
  it("an open item names nobody, and the store has no way to delete an item", async () => {
    const m = mk(); await m.open(quote({ usd: 0.3 }));
    expect((await m.list())[0]).not.toHaveProperty("decidedBy");
    expect(Object.keys(m.inbox).some((k) => /delete|remove|purge|clear/i.test(k))).toBe(false);
  });
});

describe("an open quote shows its cost and the day's room", () => {
  it("the estimate comes from the stored quote, and the room left today is the smaller day cap room", async () => {
    const m = mk(); const id = await m.open(quote({ mode: "explore", costUsd: 0.04 }));
    await m.spend.append({ projectId: "proj-a", runKind: "brief", runId: "x", kind: "model", inputTokens: 1, outputTokens: 1, usd: 0.25, at: T0 });
    const item = (await m.list()).find((i) => i.id === id)!;
    expect(item.cost).toEqual({ estimateUsd: 0.04, dayLeftUsd: 0.75 });
  });
  it("an older quote that stored usd still shows it", async () => {
    const m = mk(); await m.open(quote({ usd: 0.3 }));
    expect((await m.list())[0].cost).toMatchObject({ estimateUsd: 0.3 });
  });
  it("no estimate (no price set) gives null, never 0", async () => {
    const m = mk(); await m.open(quote({ mode: "explore", estModelCalls: 16 }));
    await m.open(quote({ usd: 0 })); await m.open(quote({ usd: "0.3" })); await m.open(quote({ costUsd: -1 }));
    for (const i of await m.list()) expect((i.cost as { estimateUsd: unknown }).estimateUsd).toBeNull();
  });
  it("with no day cap set, or when the spend record cannot be read, the room is null", async () => {
    const none = mk({ caps: { projectUsd: 5, totalUsd: 50 } }); await none.open(quote({ usd: 0.3 }));
    expect((await none.list())[0].cost).toEqual({ estimateUsd: 0.3, dayLeftUsd: null });
    const broken = { ...memorySpendStore(), daySpend: async () => { throw new Error("db down"); } } as SpendStore;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const m = mk({ spend: broken }); await m.open(quote({ usd: 0.3 }));
    const r = await m.call("GET", "/inbox");
    expect(r.status).toBe(200);
    expect(r.body.items[0].cost).toEqual({ estimateUsd: 0.3, dayLeftUsd: null });
    err.mockRestore();
  });
  it("room over spend reads 0, not a negative number", async () => {
    const m = mk(); await m.open(quote({ usd: 0.3 }));
    await m.spend.append({ projectId: "proj-a", runKind: "brief", runId: "x", kind: "model", inputTokens: 1, outputTokens: 1, usd: 2, at: T0 });
    expect((await m.list())[0].cost).toEqual({ estimateUsd: 0.3, dayLeftUsd: 0 });
  });
  it("only open quotes carry cost: decided quotes and other gates do not, and the room is read once per list", async () => {
    const spend = memorySpendStore(); const daySpend = vi.spyOn(spend, "daySpend");
    const m = mk({ spend }); const a = await m.open(quote({ usd: 0.3 })); await m.open(quote({ usd: 0.2 })); await m.open(ALERT, "monitor_alert");
    await m.call("POST", `/inbox/${a}/decide`, { id: a, body: { action: "decline" } });
    daySpend.mockClear();
    const items = await m.list();
    expect(items.filter((i) => "cost" in i)).toHaveLength(1);
    expect(daySpend).toHaveBeenCalledTimes(1);
  });
});
