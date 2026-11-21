import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { describe, expect, it } from "vitest";
import { createStudioRoutes } from "../src/studio/routes";
import { listPlugins, listSchedules, SCHEDULE_JOBS, PLUGIN_IDS } from "../src/studio/lists";
import { ensureProjectSchedules } from "../src/mastra/schedules";
import { bingPullScheduleIdFor } from "../src/seo/workflow";
import { createMonitorWorkflow } from "../src/monitor/workflow";
import { makeWorld } from "./helpers/monitor-fakes";

const token = "t".repeat(32);
const noFile = (): string => { throw new Error("no file"); };

describe("studio schedules list", () => {
  it("lists the seven system jobs, all off with no next run, when nothing is scheduled", async () => {
    const rows = await listSchedules({ get: async () => null }, "proj-a");
    expect(rows.map((r) => r.job)).toEqual([...SCHEDULE_JOBS]);
    expect(SCHEDULE_JOBS).toEqual(["listener", "visibility", "page_watch", "monitor", "seo_crawl", "gsc_pull", "bing_pull"]);
    for (const r of rows) expect(r).toMatchObject({ kind: "system", status: "off", nextRunAt: null });
    expect(rows.every((r) => r.label.length > 0)).toBe(true);
  });

  it("reads status and next run from the project's own schedule ids", async () => {
    const asked: string[] = [];
    const rows = await listSchedules({ get: async (id) => { asked.push(id); return id.startsWith("schedule_monitor-") ? { status: "active", nextFireAt: Date.parse("2026-11-19T09:00:00Z") } : id.startsWith("schedule_gscpull-") ? { status: "paused", nextFireAt: 5 } : null; } }, "proj-a");
    expect(asked).toHaveLength(7);
    expect(rows.find((r) => r.job === "monitor")).toMatchObject({ status: "on", nextRunAt: "2026-11-19T09:00:00.000Z" });
    expect(rows.find((r) => r.job === "gsc_pull")).toMatchObject({ status: "off", nextRunAt: null });
    expect(asked).toContain(`schedule_${bingPullScheduleIdFor("proj-a")}`);
    expect(rows.find((r) => r.job === "bing_pull")).toMatchObject({ label: "Bing Webmaster pull", status: "off", nextRunAt: null });
  });

  it("sees a real Mastra schedule created by ensureProjectSchedules", async () => {
    const w = makeWorld();
    const mastra = new Mastra({ workflows: { monitorRun: createMonitorWorkflow(w.deps) }, storage: new InMemoryStore() });
    const p = w.project();
    await ensureProjectSchedules(mastra, p, { monitor: true });
    const rows = await listSchedules(mastra.schedules, p);
    expect(rows.find((r) => r.job === "monitor")?.status).toBe("on");
    expect(rows.find((r) => r.job === "monitor")?.nextRunAt).toMatch(/^\d{4}-\d\d-\d\dT09:00:00\.000Z$/);
    expect(rows.find((r) => r.job === "listener")?.status).toBe("off");
  });
});

describe("studio plugins list", () => {
  it("lists gsc, bing, ga4 and linkup as not configured with an empty env", () => {
    const rows = listPlugins({}, noFile);
    expect(rows.map((r) => r.id)).toEqual([...PLUGIN_IDS]);
    expect(rows.every((r) => r.status === "not_configured")).toBe(true);
  });

  it("marks bing and linkup configured from their keys, and never returns a secret, path or value", () => {
    const env = { BING_WEBMASTER_KEY: "bing-secret-xyz", LINKUP_API_KEY: "linkup-secret-xyz", GSC_KEY_FILE: "/secret/path/gsc.json", GA4_KEY_FILE: "/secret/path/ga4.json" };
    const rows = listPlugins(env, noFile);
    expect(rows.find((r) => r.id === "bing")?.status).toBe("configured");
    expect(rows.find((r) => r.id === "linkup")?.status).toBe("configured");
    expect(rows.find((r) => r.id === "gsc")?.status).toBe("not_configured"); // file unreadable
    const text = JSON.stringify(rows);
    for (const s of ["secret", "/secret", "BING_WEBMASTER_KEY", "LINKUP_API_KEY", "GSC_KEY_FILE", "GA4_KEY_FILE"]) expect(text).not.toContain(s);
    for (const r of rows) expect(Object.keys(r).sort()).toEqual(["description", "id", "name", "status"]);
  });

  it("marks gsc configured when its key file parses", () => {
    const key = JSON.stringify({ client_email: "svc@x.iam.gserviceaccount.com", private_key: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n", token_uri: "https://oauth2.googleapis.com/token" });
    const rows = listPlugins({ GSC_KEY_FILE: "/k.json" }, () => key);
    expect(rows.find((r) => r.id === "gsc")?.status).toBe("configured");
    expect(JSON.stringify(rows)).not.toContain("PRIVATE");
  });
});

describe("studio routes", () => {
  const routes = createStudioRoutes({ internalToken: token, schedules: () => ({ get: async () => null }), env: { LINKUP_API_KEY: "k".repeat(10) }, readFile: noFile });
  const ctx = (path: string, headers: Record<string, string>) => {
    const h = new Headers(headers);
    return { req: { url: `http://x${path}`, header: (n: string) => h.get(n) ?? undefined }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) } as never;
  };
  const call = async (rs: typeof routes, path: string, headers: Record<string, string>) => {
    const r = rs.find((x) => x.path === path && x.method === "GET") as unknown as { handler: (c: unknown) => Promise<Response> };
    const res = await r.handler(ctx(path, headers));
    return { status: res.status, body: await res.json() };
  };
  const ok = { authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": "proj-a" };

  it("only registers two GET routes (no create, edit, delete or run)", () => {
    expect(routes.map((r) => `${r.method} ${r.path}`).sort()).toEqual(["GET /studio/plugins", "GET /studio/schedules"]);
  });
  it("answers 403 without the gateway token or project header", async () => {
    expect((await call(routes, "/studio/schedules", {})).status).toBe(403);
    expect((await call(routes, "/studio/plugins", { ...ok, authorization: "Bearer nope" })).status).toBe(403);
  });
  it("returns rows for a trusted caller", async () => {
    const s = await call(routes, "/studio/schedules", ok);
    expect(s.status).toBe(200);
    expect(s.body.rows).toHaveLength(7);
    const p = await call(routes, "/studio/plugins", ok);
    expect(p.body.rows.find((r: { id: string }) => r.id === "linkup").status).toBe("configured");
  });
  it("answers 503 with no detail when the schedule store fails", async () => {
    const bad = createStudioRoutes({ internalToken: token, schedules: () => ({ get: async () => { throw new Error("boom secret"); } }), env: {}, readFile: noFile });
    const r = await call(bad, "/studio/schedules", ok);
    expect(r.status).toBe(503);
    expect(JSON.stringify(r.body)).not.toContain("boom");
  });
});
