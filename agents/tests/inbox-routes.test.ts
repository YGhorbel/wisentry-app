import { describe, expect, it, vi } from "vitest";
import { createInboxRoutes } from "../src/inbox/routes";
import { memoryInboxStore } from "../src/inbox/store";
import { memoryInsightStore } from "../src/insights/store";
import { memorySpendStore } from "../src/spend/store";

const token = "t".repeat(32);
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const T0 = new Date("2026-11-16T10:00:00Z");
async function mk() {
  const inbox = memoryInboxStore();
  const resumeWorkflow = vi.fn(async () => {});
  const startExplore = vi.fn(async () => ({ started: true, status: "suspended" }));
  const routes = createInboxRoutes({ svc: { inbox, insights: memoryInsightStore(), spend: memorySpendStore(), caps: { projectUsd: 5, totalUsd: 50 }, clock: () => T0, resumeWorkflow }, internalToken: token, startExplore }) as unknown as Route[];
  const call = async (method: string, path: string, opts: { body?: unknown; params?: Record<string, string>; query?: string; headers?: Record<string, string> } = {}) => {
    const h = new Headers(opts.headers ?? { authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": "proj-a" });
    const c = { req: { url: `http://x${path}${opts.query ?? ""}`, header: (n: string) => h.get(n) ?? undefined, param: (n: string) => opts.params?.[n], json: async () => opts.body }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
    const res = await routes.find((r) => r.method === method && r.path === path.replace(/^\/inbox\/[^/]+\/decide$/, "/inbox/:id/decide"))!.handler(c);
    return { status: res.status, body: await res.json() };
  };
  const open = (project = "proj-a") => inbox.open({ projectId: project, gate: "quote", runKind: "insight_explore", runId: `r-${Math.random()}`, now: T0, detail: { usd: 0.3 }, resume: { kind: "workflow", workflowId: "insightExplore", runId: "wf", stepId: "quote", actions: ["approve", "decline"] } });
  return { call, open, resumeWorkflow, startExplore };
}

describe("inbox routes", () => {
  it("lists this project's items with their actions", async () => {
    const m = await mk(); await m.open(); await m.open("proj-b");
    const r = await m.call("GET", "/inbox");
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0]).toMatchObject({ gate: "quote", actions: ["approve", "decline"], status: "open" });
    expect((await m.call("GET", "/inbox", { query: "?status=bogus" })).status).toBe(400);
  });
  it("decides an item, once", async () => {
    const m = await mk(); const { id } = await m.open();
    expect(await m.call("POST", `/inbox/${id}/decide`, { body: { action: "approve" }, params: { id } })).toMatchObject({ status: 200, body: { status: "approved" } });
    expect(m.resumeWorkflow).toHaveBeenCalledWith({ projectId: "proj-a", workflowId: "insightExplore", runId: "wf", stepId: "quote", resumeData: { approve: true } });
    expect((await m.call("POST", `/inbox/${id}/decide`, { body: { action: "decline" }, params: { id } })).status).toBe(409);
  });
  it("refuses a bad id, a bad body, an action the item does not offer, and another project's item", async () => {
    const m = await mk(); const { id } = await m.open(); const other = (await m.open("proj-b")).id;
    expect((await m.call("POST", "/inbox/bad/decide", { body: { action: "approve" }, params: { id: "bad" } })).status).toBe(400);
    expect((await m.call("POST", `/inbox/${id}/decide`, { body: { action: "explode" }, params: { id } })).status).toBe(400);
    expect((await m.call("POST", `/inbox/${id}/decide`, { body: { action: "raise_limit" }, params: { id } })).status).toBe(400);
    expect((await m.call("POST", `/inbox/${other}/decide`, { body: { action: "approve" }, params: { id: other } })).status).toBe(404);
    expect(m.resumeWorkflow).not.toHaveBeenCalled();
  });
  it("everything answers 403 without the gateway identity", async () => {
    const m = await mk(); const { id } = await m.open(); const none = { authorization: "Bearer wrong" };
    expect((await m.call("GET", "/inbox", { headers: none })).status).toBe(403);
    expect((await m.call("POST", `/inbox/${id}/decide`, { body: { action: "approve" }, params: { id }, headers: none })).status).toBe(403);
    expect((await m.call("POST", "/insights/explore", { headers: none })).status).toBe(403);
    expect(m.startExplore).not.toHaveBeenCalled();
  });
  it("explore starts through our own route, with the project taken from the gateway headers", async () => {
    const m = await mk();
    expect(await m.call("POST", "/insights/explore", { body: { projectId: "proj-evil" } })).toMatchObject({ status: 202, body: { started: true } });
    expect(m.startExplore).toHaveBeenCalledWith("proj-a");
  });
  it("C4: without startExplore (insight modes off) the inbox routes stay and /insights/explore is not registered", () => {
    const routes = createInboxRoutes({ svc: { inbox: memoryInboxStore(), insights: memoryInsightStore(), spend: memorySpendStore(), caps: { projectUsd: 5, totalUsd: 50 }, clock: () => T0, resumeWorkflow: async () => {} }, internalToken: token }) as unknown as Route[];
    expect(routes.map((r) => `${r.method} ${r.path}`)).toEqual(["GET /inbox", "POST /inbox/:id/decide"]);
  });
});
