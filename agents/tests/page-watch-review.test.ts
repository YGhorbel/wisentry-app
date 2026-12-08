import { describe, expect, it, vi } from "vitest";
import type { FetchResult } from "../src/brief/fetch";
import { memoryEventStore, newEventId } from "../src/feeds/events";
import { memoryLeases } from "../src/lease";
import { memoryLedgerStore } from "../src/ledger/store";
import { newSourceId } from "../src/ledger/schema";
import { competitorReview, REVIEW_MAX_ROWS, SUMMARY_MAX_CHARS } from "../src/pagewatch/review";
import { addWatch, runPageWatch, type PageWatchDeps } from "../src/pagewatch/run";
import { createPageWatchRoutes } from "../src/pagewatch/routes";
import { memoryPageWatchStore } from "../src/pagewatch/store";

const P = "proj-a";
const token = "t".repeat(32);
const rival = { id: "ent_rival", kind: "competitor" as const, name: "Rivalco", aliases: [], domains: ["rivalco.example"], enabled: true };
const mine = { ...rival, id: "ent_me", kind: "brand" as const, name: "Mine", domains: ["mine.example"] };
const filler = "Our meal kits arrive every week with fresh ingredients, simple recipes and flexible plans for every household size. ".repeat(4);
const page = (body: string) => `<html><head><title>Rivalco pricing</title></head><body><main><p>${filler}</p>${body}</main></body></html>`;
const ok = (url: string, html: string): FetchResult => ({ ok: true, finalUrl: url, status: 200, html });

function world(pages: FetchResult[], entities = [rival, mine]) {
  let now = new Date("2026-11-20T09:00:00Z");
  const queue = [...pages];
  const log = vi.fn();
  const deps: PageWatchDeps = {
    store: memoryPageWatchStore(), ledger: memoryLedgerStore(), events: memoryEventStore(), leases: memoryLeases(),
    fetchPage: vi.fn(async () => queue.shift() ?? ({ ok: false, reason: "network_error" } as FetchResult)),
    entities: async () => entities, clock: () => now, log,
  };
  return { deps, log, advance: (days: number) => { now = new Date(now.getTime() + days * 86_400_000); } };
}

/** A baseline run, then a run where the pricing page gained a price line: one page_change event. */
async function changedPricing() {
  const url = "https://rivalco.example/pricing";
  const w = world([ok(url, page("<p>Starter plan.</p>")), ok(url, page("<p>Starter plan.</p><p>The new Pro plan now costs $29 per month for every team.</p>"))]);
  const added = await addWatch(w.deps, P, { entityId: "ent_rival", url });
  if (!added.ok) throw new Error("watch");
  await runPageWatch(w.deps, P);
  w.advance(1);
  await runPageWatch(w.deps, P);
  return { ...w, watchId: added.watch.id, url };
}

describe("competitor change review (#177 item 3)", () => {
  it("turns each page_change event into one row with page, kind, when, a short summary, one draft and the source link", async () => {
    const w = await changedPricing();
    const rows = await competitorReview(w.deps, P, { now: w.deps.clock(), days: 14 });
    expect(rows).toHaveLength(1);
    const r = rows[0]!;
    expect(r).toMatchObject({ watchId: w.watchId, entityId: "ent_rival", competitor: "Rivalco", page: w.url, kind: "pricing", day: "2026-11-21", changeType: "price", sourceUrl: w.url });
    expect(r.eventId).toMatch(/^evt_/);
    expect(r.summary).toContain("pricing page");
    expect(r.summary).toContain("$29 per month");
    expect(r.summary.length).toBeLessThanOrEqual(SUMMARY_MAX_CHARS);
    expect(r.draft).toMatchObject({ templateKey: "pricing.price", status: "draft" });
    expect(r.draft.text).toContain("Rivalco");
    expect(r.evidenceIds).toHaveLength(1);
  });

  it("never sends anything and makes no network call to build the review", async () => {
    const w = await changedPricing();
    const fetches = (w.deps.fetchPage as ReturnType<typeof vi.fn>).mock.calls.length;
    await competitorReview(w.deps, P, { now: w.deps.clock(), days: 14 });
    expect((w.deps.fetchPage as ReturnType<typeof vi.fn>).mock.calls.length).toBe(fetches);
  });

  it("keeps the window and the project, drops other event kinds, brands and disabled competitors, and caps the rows", async () => {
    const w = await changedPricing();
    expect(await competitorReview(w.deps, "proj-b", { now: w.deps.clock(), days: 14 })).toEqual([]);
    expect(await competitorReview(w.deps, P, { now: new Date("2026-12-30T09:00:00Z"), days: 7 })).toEqual([]);
    const base = { projectId: P, evidenceId: "ev_missing", sourceId: newSourceId(), day: "2026-11-21", feedId: w.watchId, now: new Date() };
    await w.deps.events.add({ ...base, id: newEventId(), kind: "funding", entityId: "ent_rival", urlHash: "h1" });
    await w.deps.events.add({ ...base, id: newEventId(), kind: "page_change", entityId: "ent_me", urlHash: "h2" });
    expect((await competitorReview(w.deps, P, { now: w.deps.clock(), days: 14 })).map((r) => r.entityId)).toEqual(["ent_rival"]);
    const disabled = { ...w.deps, entities: async () => [{ ...rival, enabled: false }] };
    expect(await competitorReview(disabled, P, { now: w.deps.clock(), days: 14 })).toEqual([]);
    for (let i = 0; i < REVIEW_MAX_ROWS + 5; i++) await w.deps.events.add({ ...base, id: newEventId(), kind: "page_change", entityId: "ent_rival", urlHash: `x${i}` });
    const capped = await competitorReview(w.deps, P, { now: w.deps.clock(), days: 14 });
    expect(capped.length).toBe(REVIEW_MAX_ROWS);
    expect(new Set(capped.map((r) => r.eventId)).size).toBe(REVIEW_MAX_ROWS);
    expect(await competitorReview(w.deps, P, { now: w.deps.clock(), days: 14, limit: 3 })).toHaveLength(3);
  });

  it("still gives one draft when the watch or the evidence is gone, and drops a change with no page to point to", async () => {
    const w = await changedPricing();
    const [first] = await w.deps.events.recent(P, "2026-11-01");
    await w.deps.store.remove(P, w.watchId);
    const rows = await competitorReview(w.deps, P, { now: w.deps.clock(), days: 14 });
    expect(rows[0]).toMatchObject({ watchId: null, page: w.url, kind: "pricing", sourceUrl: w.url, changeType: "price" });

    await w.deps.events.add({ ...first!, id: newEventId(), evidenceId: "ev_missing", urlHash: "noev", now: new Date() });
    const noEvidence = (await competitorReview(w.deps, P, { now: w.deps.clock(), days: 14 })).find((r) => r.evidenceIds.length === 0)!;
    expect(noEvidence).toMatchObject({ page: w.url, kind: "pricing", changeType: "new_text", draft: { templateKey: "pricing.new_text", status: "draft" } });
    expect(noEvidence.summary).not.toContain("$29");

    await w.deps.events.add({ id: newEventId(), projectId: P, kind: "page_change", entityId: "ent_rival", evidenceId: "ev_missing", sourceId: newSourceId(), day: "2026-11-21", urlHash: "lost", feedId: "pw_aaaaaaaaaaaaaaaaaaaa", now: new Date() });
    expect(await competitorReview(w.deps, P, { now: w.deps.clock(), days: 14 })).toHaveLength(2);
  });

  it("logs nothing while it builds the review", async () => {
    const w = await changedPricing();
    const before = w.log.mock.calls.length;
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await competitorReview(w.deps, P, { now: w.deps.clock(), days: 14 });
    expect(spy).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
    expect(w.log.mock.calls.length).toBe(before);
    spy.mockRestore(); err.mockRestore();
  });
});

type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const call = async (deps: PageWatchDeps, path: string, opts: { project?: string; noAuth?: boolean } = {}) => {
  const routes = createPageWatchRoutes({ deps, internalToken: token }) as unknown as Route[];
  const h = new Headers(opts.noAuth ? {} : { authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": opts.project ?? P });
  const c = { req: { url: `http://x${path}`, header: (n: string) => h.get(n) ?? undefined, param: () => undefined, json: async () => null }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
  const res = await routes.find((r) => r.method === "GET" && r.path === path.split("?")[0])!.handler(c);
  return { status: res.status, body: (await res.json()) as any };
};

describe("GET /page-watches/changes and /page-watches/presets", () => {
  it("refuses a call without identity", async () => {
    const w = world([]);
    expect((await call(w.deps, "/page-watches/changes", { noAuth: true })).status).toBe(403);
    expect((await call(w.deps, "/page-watches/presets?entityId=ent_rival", { noAuth: true })).status).toBe(403);
  });

  it("returns the review rows for this project only, with a days window of 7, 14 or 30", async () => {
    const w = await changedPricing();
    const r = await call(w.deps, "/page-watches/changes");
    expect(r.status).toBe(200);
    expect(r.body.days).toBe(14);
    expect(r.body.changes).toHaveLength(1);
    expect(r.body.changes[0].draft.status).toBe("draft");
    expect((await call(w.deps, "/page-watches/changes", { project: "proj-b" })).body.changes).toEqual([]);
    expect((await call(w.deps, "/page-watches/changes?days=30")).body.days).toBe(30);
    expect((await call(w.deps, "/page-watches/changes?days=12")).status).toBe(400);
    expect((await call(w.deps, "/page-watches/changes?days=7&x=1")).status).toBe(400);
  });

  it("answers 503 without detail when a store fails", async () => {
    const w = world([]);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = { ...w.deps, events: { ...w.deps.events, recent: async () => { throw new Error("db down https://rivalco.example/pricing"); } } };
    const r = await call(broken, "/page-watches/changes");
    expect(r).toEqual({ status: 503, body: { error: "Unavailable" } });
    err.mockRestore();
  });

  it("suggests presets for an enabled competitor only, never adding a watch", async () => {
    const w = world([]);
    const r = await call(w.deps, "/page-watches/presets?entityId=ent_rival");
    expect(r.status).toBe(200);
    expect(r.body.presets.map((p: { kind: string }) => p.kind)).toEqual(["pricing", "changelog", "homepage", "integrations"]);
    expect(r.body.presets.every((p: { confirmed: boolean }) => p.confirmed === false)).toBe(true);
    expect(await w.deps.store.list(P)).toEqual([]);
    expect((await call(w.deps, "/page-watches/presets?entityId=ent_me")).status).toBe(404);
    expect((await call(w.deps, "/page-watches/presets?entityId=ent_nope")).status).toBe(404);
    expect((await call(w.deps, "/page-watches/presets")).status).toBe(400);
  });

  it("marks a suggested address that is already watched", async () => {
    const w = world([]);
    await addWatch(w.deps, P, { entityId: "ent_rival", url: "https://rivalco.example/pricing" });
    const r = await call(w.deps, "/page-watches/presets?entityId=ent_rival");
    expect(r.body.watched).toEqual(["https://rivalco.example/pricing"]);
    expect(r.body.remaining).toBe(4);
  });
});
