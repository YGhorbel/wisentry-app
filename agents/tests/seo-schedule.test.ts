// SEO crawl and Search Console schedules. Fakes and a fake clock only: no socket, no key file, no model.
import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { describe, expect, it, vi } from "vitest";
import { memoryLeases } from "../src/lease";
import { ensureProjectSchedules } from "../src/mastra/schedules";
import { memCrawlStore } from "../src/seo/store";
import { memGscStore } from "../src/seo/gsc/store";
import type { GscConfig, GscTransport } from "../src/seo/gsc/auth";
import {
  createGscPullWorkflow, createSeoCrawlWorkflow, ensureGscPullSchedule, ensureSeoCrawlSchedule,
  GSC_PULL_CRON, gscPullScheduleIdFor, SEO_CRAWL_CRON, seoCrawlScheduleIdFor, seoSchedulesEnabled,
} from "../src/seo/workflow";

const P = "p-seo-1";
const fixedNow = () => new Date("2026-11-20T04:00:00Z");

function fakes(opts: { site?: string; config?: GscConfig } = {}) {
  const leases = memoryLeases();
  const acquire = vi.spyOn(leases, "acquire");
  const transport = vi.fn(async () => ({ status: 200, body: "{}" })) as unknown as GscTransport & ReturnType<typeof vi.fn>;
  const lookup = vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]);
  const crawlTransport = vi.fn(async () => ({ ok: false, reason: "network_error" }));
  const crawlDeps = { store: memCrawlStore(), leases, crawl: { lookup, transport: crawlTransport, userAgent: "t" } as never, siteUrl: async () => opts.site, pageCap: 5, throttleMs: 0, clock: fixedNow };
  const gscDeps = { config: opts.config ?? ({ configured: false, reason: "GSC_KEY_FILE is not set" } as GscConfig), transport, store: memGscStore(), leases, clock: fixedNow, projectProperty: async () => "sc-domain:example.com" };
  return { crawlDeps, gscDeps, acquire, transport, lookup, crawlTransport };
}
const mastraWith = (f: ReturnType<typeof fakes>) => new Mastra({ workflows: { seoCrawlRun: createSeoCrawlWorkflow(f.crawlDeps), gscPullRun: createGscPullWorkflow(f.gscDeps) }, storage: new InMemoryStore() });

describe("seo schedules", () => {
  it("is off unless SEO_SCHEDULES_ENABLED is exactly 1 or true", () => {
    expect(seoSchedulesEnabled({})).toBe(false);
    expect(seoSchedulesEnabled({ SEO_SCHEDULES_ENABLED: "0" })).toBe(false);
    expect(seoSchedulesEnabled({ SEO_SCHEDULES_ENABLED: "yes" })).toBe(false);
    expect(seoSchedulesEnabled({ SEO_SCHEDULES_ENABLED: "1" })).toBe(true);
    expect(seoSchedulesEnabled({ SEO_SCHEDULES_ENABLED: "true" })).toBe(true);
  });

  it("creates each schedule with the right id, cron and UTC timezone", async () => {
    const m = mastraWith(fakes());
    expect(await ensureSeoCrawlSchedule(m, P)).toEqual({ id: seoCrawlScheduleIdFor(P), created: true });
    expect(await ensureGscPullSchedule(m, P)).toEqual({ id: gscPullScheduleIdFor(P), created: true });
    const [c] = await m.schedules.list({ workflowId: "seoCrawlRun" });
    const [g] = await m.schedules.list({ workflowId: "gscPullRun" });
    expect(c).toMatchObject({ cron: "0 4 * * 1", timezone: "UTC" });
    expect(g).toMatchObject({ cron: "0 5 * * *", timezone: "UTC" });
    expect([SEO_CRAWL_CRON, GSC_PULL_CRON]).toEqual(["0 4 * * 1", "0 5 * * *"]);
  });

  it("a second call creates nothing, and an 'already exists' error counts as success", async () => {
    const m = mastraWith(fakes());
    await ensureSeoCrawlSchedule(m, P);
    expect((await ensureSeoCrawlSchedule(m, P)).created).toBe(false);
    expect(await m.schedules.list({ workflowId: "seoCrawlRun" })).toHaveLength(1);
    const racing = { schedules: { get: async () => undefined, create: async () => { throw new Error("Schedule already exists"); } } } as never;
    expect(await ensureGscPullSchedule(racing, P)).toEqual({ id: gscPullScheduleIdFor(P), created: false });
    const down = { schedules: { get: async () => undefined, create: async () => { throw new Error("storage down"); } } } as never;
    await expect(ensureGscPullSchedule(down, P)).rejects.toThrow("storage down");
  });

  it("ensureProjectSchedules creates nothing for a flag that is off, and reports a failure as false without stopping the rest", async () => {
    const m = mastraWith(fakes());
    expect(await ensureProjectSchedules(m, P, {})).toEqual({});
    expect(await ensureProjectSchedules(m, P, { seoCrawl: true })).toEqual({ seo_crawl: true });
    expect(await m.schedules.list({ workflowId: "gscPullRun" })).toHaveLength(0);
    expect(await ensureProjectSchedules(m, P, { gscPull: true })).toEqual({ gsc_pull: true });
    expect(await m.schedules.list({ workflowId: "seoCrawlRun" })).toHaveLength(1);
    const half = { schedules: { get: async () => undefined, create: async (s: { workflowId: string }) => { if (s.workflowId === "seoCrawlRun") throw new Error("storage down"); } } } as never;
    expect(await ensureProjectSchedules(half, P, { seoCrawl: true, gscPull: true })).toEqual({ seo_crawl: false, gsc_pull: true });
  });

  it("schedule ids are stable for one project and differ between projects", () => {
    expect(seoCrawlScheduleIdFor("Acme.Co")).toBe(seoCrawlScheduleIdFor("Acme.Co"));
    expect(seoCrawlScheduleIdFor("Acme.Co")).not.toBe(seoCrawlScheduleIdFor("acme-co"));
    expect(gscPullScheduleIdFor("a")).not.toBe(gscPullScheduleIdFor("b"));
    expect(seoCrawlScheduleIdFor(P)).not.toBe(gscPullScheduleIdFor(P));
  });
});

describe("seoCrawlRun and gscPullRun", () => {
  it("gscPullRun with no key returns not_configured: no lease, no transport call", async () => {
    const f = fakes();
    const r = await (await createGscPullWorkflow(f.gscDeps).createRun()).start({ inputData: { projectId: P } });
    expect(r.status).toBe("success");
    const out = (r as { result: Record<string, unknown> }).result;
    expect(out.status).toBe("not_configured");
    expect(f.acquire).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
    expect(Object.keys(out)).toEqual(["status"]);
  });

  it("seoCrawlRun on a project with no site returns no_site and touches nothing", async () => {
    const f = fakes();
    const r = await (await createSeoCrawlWorkflow(f.crawlDeps).createRun()).start({ inputData: { projectId: P } });
    const out = (r as { result: Record<string, unknown> }).result;
    expect(out.status).toBe("no_site");
    expect(Object.keys(out)).toEqual(["status"]);
    expect(f.acquire).not.toHaveBeenCalled();
    expect(f.lookup).not.toHaveBeenCalled();
  });

  it("output carries status and counts only: no URL, query text or key", async () => {
    const f = fakes({ site: "https://example.com" });
    const r = await (await createSeoCrawlWorkflow(f.crawlDeps).createRun()).start({ inputData: { projectId: P } });
    const out = (r as { result: Record<string, unknown> }).result;
    expect(Object.keys(out).every((k) => ["status", "runId", "pages", "capped", "blockedByRobots", "counts"].includes(k))).toBe(true);
    expect(JSON.stringify(out)).not.toMatch(/https?:|example\.com|PRIVATE KEY/);
    const g = fakes({ config: { configured: false, reason: "key at /secret/path.json missing" } });
    const gr = await (await createGscPullWorkflow(g.gscDeps).createRun()).start({ inputData: { projectId: P } });
    expect(JSON.stringify((gr as { result: unknown }).result)).not.toMatch(/secret|path\.json/);
  });

  it("gscPullRun takes an optional refresh; a no-key run calls it never and the output stays status-only", async () => {
    const f = fakes();
    const refresh = vi.fn(async () => ({ match: "ok" as const, candidates: "off" as const }));
    const r = await (await createGscPullWorkflow(f.gscDeps, refresh).createRun()).start({ inputData: { projectId: P } });
    expect(Object.keys((r as { result: Record<string, unknown> }).result)).toEqual(["status"]);
    expect(refresh).not.toHaveBeenCalled();
  });
});
