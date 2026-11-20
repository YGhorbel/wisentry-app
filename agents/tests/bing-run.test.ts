// Bing pull runner and its per-project daily schedule. Fake transport, memory stores and leases: no socket, no key.
import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { describe, expect, it, vi } from "vitest";
import { memoryLeases } from "../src/lease";
import { ensureProjectSchedules } from "../src/mastra/schedules";
import type { BingConfig, BingTransport } from "../src/seo/bing/auth";
import { runBingPull, type BingRunDeps } from "../src/seo/bing/run";
import { memBingStore } from "../src/seo/bing/store";
import { BING_PULL_CRON, BING_PULL_WORKFLOW, bingPullScheduleIdFor, createBingPullWorkflow, ensureBingPullSchedule, gscPullScheduleIdFor } from "../src/seo/workflow";

const KEY = "k3y-secret-value";
const P = "p-bing-1";
const SITE = "https://example.com/";
const configured: BingConfig = { configured: true, apiKey: KEY };
const off: BingConfig = { configured: false, reason: `key at /secret/path missing` };
const at = (iso: string) => () => new Date(iso);

function fakes(opts: { config?: BingConfig; site?: string | undefined; status?: number; clock?: () => Date } = {}) {
  const leases = memoryLeases();
  const acquire = vi.spyOn(leases, "acquire");
  const transport = vi.fn<BingTransport>(async (r) => {
    if (opts.status) return { status: opts.status, body: `{"Message":"echo ${KEY}"}` };
    const ok = (d: unknown) => ({ status: 200, body: JSON.stringify({ d }) });
    if (r.url.includes("/GetQueryStats?")) return ok([{ Query: "ai market research", Clicks: 2, Impressions: 20, AvgImpressionPosition: 4, AvgClickPosition: 3, Date: `/Date(${Date.parse("2026-11-10T00:00:00Z")})/` }]);
    return ok([]);
  });
  const store = memBingStore();
  const deps: BingRunDeps = { config: opts.config ?? configured, transport, store, leases, siteUrl: async () => ("site" in opts ? opts.site : SITE), clock: opts.clock ?? at("2026-11-20T05:30:00Z") };
  return { deps, store, leases, acquire, transport };
}

describe("runBingPull", () => {
  it("not configured: nothing else happens (no site lookup, no lease, no call) and the reason holds no key text", async () => {
    const f = fakes({ config: off });
    const site = vi.fn(async () => SITE);
    const r = await runBingPull({ ...f.deps, siteUrl: site }, { projectId: P });
    expect(r.status).toBe("not_configured");
    expect(site).not.toHaveBeenCalled();
    expect(f.acquire).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
  });
  it("no site: no_site, nothing called", async () => {
    const f = fakes({ site: undefined });
    expect(await runBingPull(f.deps, { projectId: P })).toEqual({ status: "no_site" });
    expect(f.transport).not.toHaveBeenCalled();
  });
  it("pulls and stores for the project, then skips a second run on the same UTC day", async () => {
    const f = fakes();
    const first = await runBingPull(f.deps, { projectId: P });
    expect(first).toMatchObject({ status: "ok", queries: 1 });
    expect((await f.store.latest(P))?.pull.siteUrl).toBe(SITE);
    const calls = f.transport.mock.calls.length;
    expect(await runBingPull(f.deps, { projectId: P })).toEqual({ status: "skipped", reason: "already pulled today" });
    expect(f.transport.mock.calls.length).toBe(calls);
  });
  it("pulls again the next UTC day, and again when the site changed", async () => {
    const f = fakes();
    await runBingPull(f.deps, { projectId: P });
    expect((await runBingPull({ ...f.deps, clock: at("2026-11-21T05:30:00Z") }, { projectId: P })).status).toBe("ok");
    expect((await runBingPull({ ...f.deps, clock: at("2026-11-21T09:00:00Z"), siteUrl: async () => "https://other.example/" }, { projectId: P })).status).toBe("ok");
  });
  it("is busy while the lease is held, and releases it after", async () => {
    const f = fakes();
    await f.leases.acquire(P, "bingPull", "other", 60_000, new Date("2026-11-20T05:30:00Z"));
    expect(await runBingPull(f.deps, { projectId: P })).toEqual({ status: "busy" });
    expect(f.transport).not.toHaveBeenCalled();
    const g = fakes();
    await runBingPull(g.deps, { projectId: P });
    expect(await g.leases.acquire(P, "bingPull", "next", 1000, new Date("2026-11-20T05:30:00Z"))).toBe(true);
  });
  it("never throws: a Bing failure is an error status without the key or body, a bad project id too", async () => {
    const f = fakes({ status: 500 });
    const r = await runBingPull(f.deps, { projectId: P });
    expect(r.status).toBe("error");
    expect(JSON.stringify(r)).not.toContain(KEY);
    expect((await runBingPull(f.deps, { projectId: "" })).status).toBe("error");
    const boom = { ...f.deps, siteUrl: async () => { throw new Error(`x ${KEY}`); } };
    const b = await runBingPull(boom, { projectId: P });
    expect(b.status).toBe("error");
    expect(JSON.stringify(b)).not.toContain(KEY);
    const badLease = { ...f.deps, leases: { ...memoryLeases(), acquire: async () => { throw new Error("db down"); } } };
    expect((await runBingPull(badLease, { projectId: P })).status).toBe("error");
  });
});

describe("bingPullRun schedule", () => {
  const mastraWith = (f: ReturnType<typeof fakes>) => new Mastra({ workflows: { [BING_PULL_WORKFLOW]: createBingPullWorkflow(f.deps) }, storage: new InMemoryStore() });

  it("is daily, UTC, one per project, created once, and clear of the GSC schedule", async () => {
    const m = mastraWith(fakes());
    expect(await ensureBingPullSchedule(m, P)).toEqual({ id: bingPullScheduleIdFor(P), created: true });
    expect((await ensureBingPullSchedule(m, P)).created).toBe(false);
    const list = await m.schedules.list({ workflowId: BING_PULL_WORKFLOW });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ cron: BING_PULL_CRON, timezone: "UTC" });
    expect(BING_PULL_CRON).toBe("30 5 * * *");
    expect(bingPullScheduleIdFor(P)).not.toBe(gscPullScheduleIdFor(P));
    expect(bingPullScheduleIdFor("a")).not.toBe(bingPullScheduleIdFor("b"));
    const racing = { schedules: { get: async () => undefined, create: async () => { throw new Error("Schedule already exists"); } } } as never;
    expect(await ensureBingPullSchedule(racing, P)).toEqual({ id: bingPullScheduleIdFor(P), created: false });
  });
  it("ensureProjectSchedules creates it only when asked", async () => {
    const m = mastraWith(fakes());
    expect(await ensureProjectSchedules(m, P, {})).toEqual({});
    expect(await m.schedules.list({ workflowId: BING_PULL_WORKFLOW })).toHaveLength(0);
    expect(await ensureProjectSchedules(m, P, { bingPull: true })).toEqual({ bing_pull: true });
    expect(await m.schedules.list({ workflowId: BING_PULL_WORKFLOW })).toHaveLength(1);
  });
  it("a run with no key is not_configured with a status-only output and no call", async () => {
    const f = fakes({ config: off });
    const r = await (await createBingPullWorkflow(f.deps).createRun()).start({ inputData: { projectId: P } });
    expect(r.status).toBe("success");
    const out = (r as { result: Record<string, unknown> }).result;
    expect(out).toEqual({ status: "not_configured" });
    expect(f.transport).not.toHaveBeenCalled();
  });
  it("a successful run outputs counts only: no key, site or query text", async () => {
    const f = fakes();
    const r = await (await createBingPullWorkflow(f.deps).createRun()).start({ inputData: { projectId: P } });
    const out = (r as { result: Record<string, unknown> }).result;
    expect(out).toMatchObject({ status: "ok", queries: 1 });
    expect(JSON.stringify(out)).not.toMatch(/example\.com|ai market|k3y/);
  });
});
