import { describe, expect, it, vi } from "vitest";
import { memoryEventStore } from "../src/feeds/events";
import { memoryLeases } from "../src/lease";
import { memoryLedgerStore } from "../src/ledger/store";
import { createPageWatchRoutes } from "../src/pagewatch/routes";
import type { PageWatchDeps } from "../src/pagewatch/run";
import { memoryPageWatchStore } from "../src/pagewatch/store";

const token = "t".repeat(32);
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const rival = { id: "ent_rival", kind: "competitor" as const, name: "Rivalco", aliases: [], domains: ["rivalco.example"], enabled: true };

function mk() {
  const deps: PageWatchDeps = {
    store: memoryPageWatchStore(), ledger: memoryLedgerStore(), events: memoryEventStore(), leases: memoryLeases(),
    fetchPage: vi.fn(async () => ({ ok: false, reason: "network_error" }) as never), entities: async () => [rival], clock: () => new Date("2026-11-20T09:00:00Z"), log: () => {},
  };
  const routes = createPageWatchRoutes({ deps, internalToken: token }) as unknown as Route[];
  const call = async (method: string, path: string, opts: { body?: unknown; params?: Record<string, string>; project?: string; noAuth?: boolean } = {}) => {
    const h = new Headers(opts.noAuth ? {} : { authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": opts.project ?? "proj-a" });
    const c = { req: { url: `http://x${path}`, header: (n: string) => h.get(n) ?? undefined, param: (n: string) => opts.params?.[n], json: async () => opts.body }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
    const res = await routes.find((r) => r.method === method && r.path === path.replace(/\/pw_[a-z0-9]+$/, "/:id"))!.handler(c);
    return { status: res.status, body: await res.json() };
  };
  return { call, deps };
}

describe("page watch routes", () => {
  it("refuses a call without identity", async () => {
    const m = mk();
    for (const [method, path] of [["GET", "/page-watches"], ["POST", "/page-watches"], ["DELETE", "/page-watches/pw_aaaaaaaaaaaaaaaaaaaa"]] as const) expect((await m.call(method, path, { noAuth: true })).status).toBe(403);
  });
  it("adds, lists and deletes a watch; the list carries no page text and only this project's rows", async () => {
    const m = mk();
    const add = await m.call("POST", "/page-watches", { body: { entityId: "ent_rival", url: "https://rivalco.example/pricing" } });
    expect(add.status).toBe(201);
    const id = add.body.watch.id;
    await m.call("POST", "/page-watches", { project: "proj-b", body: { entityId: "ent_rival", url: "https://rivalco.example/pricing" } });
    const list = await m.call("GET", "/page-watches");
    expect(list.body.watches).toEqual([expect.objectContaining({ id, entityId: "ent_rival", status: "active" })]);
    expect(await m.call("DELETE", `/page-watches/${id}`, { params: { id }, project: "proj-b" })).toMatchObject({ status: 404 });
    expect(await m.call("DELETE", `/page-watches/${id}`, { params: { id } })).toMatchObject({ status: 200, body: { removed: true } });
    expect((await m.call("GET", "/page-watches")).body.watches).toEqual([]);
  });
  it("validates the body and maps refusals to 400, 409 and 422 without echoing the url", async () => {
    const m = mk();
    expect((await m.call("POST", "/page-watches", { body: { entityId: "ent_rival" } })).status).toBe(400);
    expect((await m.call("POST", "/page-watches", { body: { entityId: "ent_rival", url: "https://rivalco.example/a", extra: 1 } })).status).toBe(400);
    const bad = await m.call("POST", "/page-watches", { body: { entityId: "ent_rival", url: "https://other.example/a" } });
    expect(bad).toMatchObject({ status: 422, body: { error: "host_not_competitor" } });
    expect(JSON.stringify(bad.body)).not.toContain("other.example");
    await m.call("POST", "/page-watches", { body: { entityId: "ent_rival", url: "https://rivalco.example/a" } });
    expect((await m.call("POST", "/page-watches", { body: { entityId: "ent_rival", url: "https://rivalco.example/a" } })).status).toBe(409);
  });
  it("rejects a malformed watch id on delete", async () => {
    const m = mk();
    expect((await m.call("DELETE", "/page-watches/pw_aaaaaaaaaaaaaaaaaaaa", { params: { id: "bad" } })).status).toBe(400);
  });
});
