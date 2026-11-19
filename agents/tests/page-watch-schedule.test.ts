// Page watch daily schedule (08:00 UTC, Mastra, in-process). Fakes only: no network, no model, no AWS.
import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { describe, expect, it, vi } from "vitest";
import type { FetchResult } from "../src/brief/fetch";
import { eventCandidates, memoryEventStore } from "../src/feeds/events";
import { memoryLeases } from "../src/lease";
import { memoryLedgerStore } from "../src/ledger/store";
import { ensureProjectSchedules } from "../src/mastra/schedules";
import { createPageWatchWorkflow, ensurePageWatchSchedule, pageWatchScheduleIdFor, PAGE_WATCH_CRON } from "../src/pagewatch/workflow";
import { addWatch, type PageWatchDeps } from "../src/pagewatch/run";
import { memoryPageWatchStore } from "../src/pagewatch/store";
import { MONITOR_CRON } from "../src/monitor/workflow";

const P = "p-sched-1";
const rival = { id: "ent_rival", kind: "competitor" as const, name: "Rivalco", aliases: [], domains: ["rivalco.example"], enabled: true };
const filler = "Our meal kits arrive every week with fresh ingredients, simple recipes and flexible plans for every household size. ".repeat(4);
const page = (n: number): FetchResult => ({ ok: true, finalUrl: "https://rivalco.example/pricing", status: 200, html: `<html><head><title>Rivalco</title></head><body><main><p>${filler}</p><p>Pro plan costs ${n} dollars a month.</p></main></body></html>` });

function world(pages: FetchResult[]) {
  let now = new Date("2026-11-20T08:00:00Z");
  const queue = [...pages];
  const deps: PageWatchDeps = {
    store: memoryPageWatchStore(), ledger: memoryLedgerStore(), events: memoryEventStore(), leases: memoryLeases(),
    fetchPage: vi.fn(async () => queue.shift() ?? ({ ok: false, reason: "network_error" } as FetchResult)),
    entities: async () => [rival], clock: () => now, log: () => undefined,
  };
  return { deps, advance: (ms: number) => { now = new Date(now.getTime() + ms); } };
}
const mastraWith = (deps: PageWatchDeps) => new Mastra({ workflows: { pageWatchRun: createPageWatchWorkflow(deps) }, storage: new InMemoryStore() });

describe("pageWatchRun workflow and schedule", () => {
  it("runs through Mastra and returns counts only", async () => {
    const w = world([page(10)]);
    await addWatch(w.deps, P, { entityId: "ent_rival", url: "https://rivalco.example/pricing" });
    const r = await (await createPageWatchWorkflow(w.deps).createRun()).start({ inputData: { projectId: P } });
    expect(r.status).toBe("success");
    expect((r as { result: { counts: Record<string, number> } }).result.counts).toEqual({ baseline: 1 });
  });

  it("creates one schedule per project at 08:00 UTC, once, even when called twice at the same time", async () => {
    const mastra = mastraWith(world([]).deps);
    const [a, b] = await Promise.all([ensurePageWatchSchedule(mastra, P), ensurePageWatchSchedule(mastra, P)]);
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
    expect(await mastra.schedules.list({ workflowId: "pageWatchRun" })).toHaveLength(1);
    expect(PAGE_WATCH_CRON).toBe("0 8 * * *");
    expect(pageWatchScheduleIdFor("Acme.Co")).not.toBe(pageWatchScheduleIdFor("acme-co"));
  });

  it("ensureProjectSchedules adds page_watch only when asked, which wiring does only with the monitor on", async () => {
    const mastra = mastraWith(world([]).deps);
    expect(await ensureProjectSchedules(mastra, P, {})).toEqual({});
    expect(await mastra.schedules.list({ workflowId: "pageWatchRun" })).toHaveLength(0);
    expect(await ensureProjectSchedules(mastra, P, { pageWatch: true })).toEqual({ page_watch: true });
    expect(await ensureProjectSchedules(mastra, P, { pageWatch: true })).toEqual({ page_watch: true });
    expect(await mastra.schedules.list({ workflowId: "pageWatchRun" })).toHaveLength(1);
    const broken = { schedules: { get: async () => undefined, create: async () => { throw new Error("storage down"); } } } as never;
    expect(await ensureProjectSchedules(broken, P, { pageWatch: true })).toEqual({ page_watch: false });
  });

  it("a change found at 08:00 is a candidate for the 09:00 monitor run the same day", async () => {
    expect(PAGE_WATCH_CRON < MONITOR_CRON).toBe(true); // "0 8 * * *" runs before "0 9 * * *"
    const w = world([page(10), page(12)]);
    await addWatch(w.deps, P, { entityId: "ent_rival", url: "https://rivalco.example/pricing" });
    const wf = createPageWatchWorkflow(w.deps);
    await (await wf.createRun()).start({ inputData: { projectId: P } }); // day 1, 08:00: baseline
    w.advance(86_400_000);
    const r = await (await wf.createRun()).start({ inputData: { projectId: P } }); // day 2, 08:00
    expect((r as { result: { counts: Record<string, number> } }).result.counts).toMatchObject({ changed: 1 });
    const cands = await eventCandidates(w.deps.events)(P, "2026-11-21"); // what the 09:00 monitor reads for that day
    expect(cands).toHaveLength(1);
    expect(cands[0]).toMatchObject({ rule: "competitor_event", after: { kind: "page_change", entity: "ent_rival" } });
  });
});
