import { describe, expect, it } from "vitest";
import { buildDossier } from "../src/report/explorer";
import { createReportRoutes } from "../src/report/routes";
import { memoryEventStore, type MarketEvent } from "../src/feeds/events";
import { memoryPageWatchStore, type PageWatch } from "../src/pagewatch/store";
import { NOW, reportWorld } from "./helpers/report-fakes";

const TODAY = "2026-11-17";
const brief = { competitors: { status: "observed", value: ["Halo", "Lumen"], quote: "q" } } as never;
const ent = (id: string, name: string, entityKey: string, projectId = "p1") => ({ id, projectId, kind: "competitor", name, domains: [`${entityKey}`], aliases: [], entityKey, source: "user", enabled: true }) as never;
const ev = (id: string, entityId: string, kind: string, day: string, projectId = "p1"): MarketEvent => ({ id, projectId, kind: kind as never, entityId, evidenceId: "e", sourceId: "s", day, urlHash: id, feedId: "f" });
const watch = (id: string, entityId: string, status: PageWatch["status"], lastCheckedAt?: string, projectId = "p1"): PageWatch => ({ id, projectId, entityId, url: `https://x.example/${id}`, status, ...(lastCheckedAt ? { lastCheckedAt } : {}) });
const entities = [ent("ent_1", "Halo", "halo.example"), ent("ent_2", "Lumen", "lumen")];
const events = [ev("a", "ent_1", "page_change", "2026-11-10"), ev("b", "ent_1", "funding", "2026-11-12"), ev("c", "ent_1", "page_change", "2026-10-08"), ev("d", "ent_2", "page_change", "2026-11-16")];
const watches = [watch("w1", "ent_1", "active", "2026-11-16T01:00:00.000Z"), watch("w2", "ent_1", "fetch_failed"), watch("w3", "ent_2", "active", "2026-11-15T00:00:00.000Z")];

describe("buildDossier joins", () => {
  it("counts events in 30 days and watches on the right competitor only", () => {
    const [halo, lumen] = buildDossier(brief, [], { entities, events, watches, today: TODAY });
    expect(halo).toMatchObject({ entityId: "ent_1", domains: ["halo.example"], events: { last30d: 2, byKind: { page_change: 1, funding: 1 }, lastDay: "2026-11-12" }, pageWatches: { total: 2, active: 1, lastCheckedAt: "2026-11-16T01:00:00.000Z" } });
    expect(lumen).toMatchObject({ entityId: "ent_2", events: { last30d: 1, byKind: { page_change: 1 } }, pageWatches: { total: 1, active: 1 } });
  });
  it("ignores other projects' events and watches", () => {
    const foreign = [ev("x", "ent_1", "funding", "2026-11-16", "p2")];
    const fw = [watch("wx", "ent_1", "active", undefined, "p2")];
    const [halo] = buildDossier(brief, [], { entities, events: foreign, watches: fw, today: TODAY, projectId: "p1" });
    expect(halo.events?.last30d).toBe(0);
    expect(halo.pageWatches?.total).toBe(0);
  });
  it("lists a competitor with no entity with zero counts and no entityId", () => {
    const [halo, lumen] = buildDossier(brief, [], { entities: [entities[0]], events, watches, today: TODAY });
    expect(halo.entityId).toBe("ent_1");
    expect(lumen).toMatchObject({ competitor: "Lumen", key: "lumen", domains: [], events: { last30d: 0, byKind: {} }, pageWatches: { total: 0, active: 0 } });
    expect(lumen).not.toHaveProperty("entityId");
    expect(lumen.events).not.toHaveProperty("lastDay");
  });
  it("without entities, events or watches adds nothing but key", () => {
    const d = buildDossier(brief, [], { today: TODAY });
    expect(d[0]).toEqual({ competitor: "Halo", key: "halo", claims: [], evidenceQuotes: 0 });
  });
  it("leaves out only the field whose dep is absent", () => {
    const [h] = buildDossier(brief, [], { entities, events, today: TODAY });
    expect(h).toHaveProperty("events");
    expect(h).not.toHaveProperty("pageWatches");
  });
});

describe("GET /reports/:id/competitors with stores", () => {
  const token = "t".repeat(32);
  it("reads events.recent and watches.list for the caller's project only", async () => {
    const w = await reportWorld();
    const id = await w.reports.startReport({ projectId: "p1", insightRunIds: [], now: NOW });
    const es = memoryEventStore(), ws = memoryPageWatchStore();
    const today = NOW.toISOString().slice(0, 10);
    for (const e of [ev("a", "ent_1", "page_change", today), ev("b", "ent_1", "funding", today), ev("c", "ent_1", "page_change", "2000-01-01"), ev("z", "ent_1", "funding", today, "p2")]) await es.add({ ...e, now: NOW });
    await ws.add({ ...watch("w1", "ent_1", "active"), now: NOW });
    await ws.add({ ...watch("w2", "ent_1", "fetch_failed"), now: NOW });
    await ws.add({ ...watch("w9", "ent_1", "active", undefined, "p2"), now: NOW });
    const routes = createReportRoutes({ reports: w.reports, ledger: w.ledger, briefs: { latest: async () => brief }, internalToken: token, now: () => NOW, start: () => {}, entities: async (p) => entities.filter((e: any) => e.projectId === p), events: es, watches: ws }) as unknown as Array<{ path: string; method: string; handler: (c: unknown) => Promise<Response> }>;
    const h = routes.find((r) => r.method === "GET" && r.path === "/reports/:id/competitors")!.handler;
    const hd = new Headers({ authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "p1" });
    const c = { req: { header: (n: string) => hd.get(n) ?? undefined, raw: new Request("http://agents/x", { headers: hd }), param: () => id }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
    const body = (await (await h(c)).json()) as any;
    expect(body.competitors[0]).toMatchObject({ entityId: "ent_1", events: { last30d: 2, byKind: { page_change: 1, funding: 1 } }, pageWatches: { total: 2, active: 1 } });
    expect(body.competitors[1].events.last30d).toBe(0);
  });
});
