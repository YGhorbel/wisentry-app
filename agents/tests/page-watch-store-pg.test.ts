// Contract tests for the page watch store: the same cases run on the memory store and on Postgres (0034).
// The Postgres half needs DATABASE_URL and the migrated schema (npm run db:migrate); without it, it is skipped.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import type { FetchResult } from "../src/brief/fetch";
import { pgEventStore } from "../src/feeds/events";
import { pgLeases } from "../src/lease";
import { pgLedgerStore } from "../src/ledger/store";
import { MAX_WATCHES_PER_PROJECT, addWatch, runPageWatch, type PageWatchDeps } from "../src/pagewatch/run";
import { memoryPageWatchStore, newWatchId, pgPageWatchStore, WATCH_ID_RE, type PageWatch, type PageWatchStore } from "../src/pagewatch/store";

const rid = () => Math.random().toString(36).slice(2, 10);
const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 6 }) : null;
const created: string[] = [];
const NOW = new Date("2026-11-20T09:00:00.000Z");
const watch = (p: string, n: number, ent: string): PageWatch & { now: Date } => ({ id: newWatchId(), projectId: p, entityId: ent, url: `https://rival.example/p${n}`, status: "active", now: NOW });
const bare = ({ now: _n, ...w }: PageWatch & { now: Date }): PageWatch => w;

/** A project with one competitor. vis_entities.id is a global key, so every project gets its own entity id. */
async function project(): Promise<{ p: string; ent: string }> {
  const p = `pgtest-pw-${rid()}`, ent = `ent_${rid()}${rid()}${rid()}`.replace(/[^a-z0-9_]/g, "").slice(0, 24).padEnd(24, "x");
  created.push(p);
  if (pool) await pool.query("INSERT INTO app.vis_entities (id, project_id, kind, name, entity_key, source, domains) VALUES ($1,$2,'competitor','Rival','rival','user','{rival.example}')", [ent, p]);
  return { p, ent };
}

function contract(name: string, make: () => PageWatchStore) {
  describe(name, () => {
    it("adds, lists in insertion order and counts", async () => {
      const s = make(), { p, ent } = await project();
      const a = watch(p, 1, ent), b = { ...watch(p, 2, ent), now: new Date(NOW.getTime() + 1000) };
      expect(await s.add(a)).toEqual({ created: true });
      expect(await s.add(b)).toEqual({ created: true });
      expect(await s.list(p)).toEqual([bare(a), bare(b)]);
      expect(await s.count(p)).toBe(2);
    });
    it("refuses a second watch of the same project and url", async () => {
      const s = make(), { p, ent } = await project();
      expect((await s.add(watch(p, 1, ent))).created).toBe(true);
      expect((await s.add(watch(p, 1, ent))).created).toBe(false);
      expect(await s.count(p)).toBe(1);
    });
    it("remove deletes only the project's own watch", async () => {
      const s = make(), a = await project(), b = await project();
      const wa = watch(a.p, 1, a.ent);
      await s.add(wa); await s.add(watch(b.p, 1, b.ent));
      expect(await s.remove(b.p, wa.id)).toBe(false);
      expect(await s.count(a.p)).toBe(1);
      expect(await s.remove(a.p, wa.id)).toBe(true);
      expect(await s.remove(a.p, wa.id)).toBe(false);
      expect(await s.count(b.p)).toBe(1);
    });
    it("setState round-trips every field, and a later setState replaces them all", async () => {
      const s = make(), { p, ent } = await project();
      const w = watch(p, 1, ent);
      await s.add(w);
      const st = { status: "active" as const, lastCheckedAt: "2026-11-21T09:00:00.000Z", lastTextHash: "a".repeat(64), lastSourceId: "src_1", lastTruncated: false };
      await s.setState(p, w.id, st);
      expect((await s.list(p))[0]).toMatchObject(st);
      await s.setState(p, w.id, { status: "js_shell" });
      const after = (await s.list(p))[0]!;
      expect(after.status).toBe("js_shell");
      for (const k of ["lastCheckedAt", "lastTextHash", "lastSourceId", "lastTruncated"] as const) expect(after[k]).toBeUndefined();
    });
    it("setState from another project changes nothing", async () => {
      const s = make(), a = await project(), b = await project();
      const w = watch(a.p, 1, a.ent);
      await s.add(w);
      await s.setState(b.p, w.id, { status: "fetch_failed" });
      expect((await s.list(a.p))[0]!.status).toBe("active");
    });
    it("lists nothing for an unknown project", async () => {
      expect(await make().list(`pgtest-pw-none-${rid()}`)).toEqual([]);
    });
    it("two concurrent adds with 4 watches in place end at 5 watches and one capped", async () => {
      const s = make(), { p, ent } = await project();
      for (let i = 0; i < MAX_WATCHES_PER_PROJECT - 1; i++) await s.add(watch(p, i, ent));
      const rs = await Promise.all([100, 101].map((n) => s.add({ ...watch(p, n, ent), maxPerProject: MAX_WATCHES_PER_PROJECT })));
      expect(rs.filter((r) => r.created)).toHaveLength(1);
      expect(rs.filter((r) => r.capped)).toHaveLength(1);
      expect(await s.count(p)).toBe(MAX_WATCHES_PER_PROJECT);
    });
    it("many concurrent adds never pass the cap", async () => {
      const s = make(), { p, ent } = await project();
      const rs = await Promise.all(Array.from({ length: 8 }, (_, n) => s.add({ ...watch(p, n, ent), maxPerProject: MAX_WATCHES_PER_PROJECT })));
      expect(rs.filter((r) => r.created)).toHaveLength(MAX_WATCHES_PER_PROJECT);
      expect(await s.count(p)).toBe(MAX_WATCHES_PER_PROJECT);
    });
    it("a duplicate url at the cap is a duplicate, not capped", async () => {
      const s = make(), { p, ent } = await project();
      for (let i = 0; i < MAX_WATCHES_PER_PROJECT; i++) await s.add(watch(p, i, ent));
      const r = await s.add({ ...watch(p, 0, ent), maxPerProject: MAX_WATCHES_PER_PROJECT });
      expect(r.created).toBe(false);
      expect(r.capped).toBeFalsy();
    });
  });
}

contract("page watch store (memory)", memoryPageWatchStore);

const filler = "Our meal kits arrive every week with fresh ingredients, simple recipes and flexible plans for every household size. ".repeat(4);
const html = (body: string) => `<html><head><title>Rival pricing</title></head><body><main><p>${filler}</p>${body}</main></body></html>`;
const ok = (body: string): FetchResult => ({ ok: true, finalUrl: "https://rival.example/pricing", status: 200, html: html(body) });

describe.skipIf(!pool)("postgres page watch store (needs DATABASE_URL and the migrated schema)", () => {
  contract("page watch store (postgres)", () => pgPageWatchStore(pool!));

  const depsFor = (ent: string, pages: FetchResult[] = []): PageWatchDeps => ({
    store: pgPageWatchStore(pool!), ledger: pgLedgerStore(pool!), events: pgEventStore(pool!), leases: pgLeases(pool!),
    fetchPage: async () => pages.shift() ?? ({ ok: false, reason: "network_error" } as FetchResult),
    entities: async () => [{ id: ent, kind: "competitor", name: "Rival", aliases: [], domains: ["rival.example"], enabled: true }],
    clock: () => NOW, log: () => {},
  });

  describe("postgres-only behaviour", () => {
    it("addWatch with the real store: two concurrent adds at 4 watches give one ok and one watch_cap", async () => {
      const { p, ent } = await project();
      const deps = depsFor(ent);
      for (let i = 0; i < MAX_WATCHES_PER_PROJECT - 1; i++) expect((await addWatch(deps, p, { entityId: ent, url: `https://rival.example/p${i}` })).ok).toBe(true);
      const rs = await Promise.all([200, 201].map((n) => addWatch(deps, p, { entityId: ent, url: `https://rival.example/p${n}` })));
      expect(rs.filter((r) => r.ok)).toHaveLength(1);
      expect(rs.filter((r) => !r.ok && r.error === "watch_cap")).toHaveLength(1);
      expect(await deps.store.count(p)).toBe(MAX_WATCHES_PER_PROJECT);
    });
    it("a run stores a baseline, then a page_change event with evidence, on the real ledger and event stores", async () => {
      const { p, ent } = await project();
      const pages = [ok("<p>Pro plan costs 10 dollars a month.</p>"), ok("<p>Pro plan costs 12 dollars a month.</p>")];
      const deps = depsFor(ent, pages);
      expect((await addWatch(deps, p, { entityId: ent, url: "https://rival.example/pricing" })).ok).toBe(true);
      expect((await runPageWatch(deps, p)).counts).toMatchObject({ baseline: 1 });
      const later = { ...deps, clock: () => new Date(NOW.getTime() + 86_400_000) };
      const r = await runPageWatch(later, p);
      expect(r.counts).toMatchObject({ changed: 1, event_page_change: 1 });
      const ev = await deps.events.recent(p, "2000-01-01");
      expect(ev.map((e) => e.kind)).toEqual(["page_change"]);
      expect(ev[0]!.entityId).toBe(ent);
    });
    it("the schema refuses a bad id, a non-https url and an unknown status", async () => {
      const { p, ent } = await project();
      const ins = (id: string, u: string, st = "active") => pool!.query("INSERT INTO app.page_watches (id, project_id, entity_id, url, status, created_at) VALUES ($1,$2,$3,$4,$5,now())", [id, p, ent, u, st]);
      await expect(ins("pw_bad", "https://rival.example/x")).rejects.toThrow();
      await expect(ins(newWatchId(), "http://rival.example/x")).rejects.toThrow();
      await expect(ins(newWatchId(), "https://rival.example/y", "bogus")).rejects.toThrow();
      expect(WATCH_ID_RE.test(newWatchId())).toBe(true);
    });
    it("a watch needs an entity of the same project, and deleting the entity deletes its watches", async () => {
      const a = await project(), b = await project();
      const s = pgPageWatchStore(pool!);
      await expect(s.add(watch(a.p, 1, b.ent))).rejects.toThrow(); // b's entity under project a
      await s.add(watch(a.p, 1, a.ent));
      await pool!.query("DELETE FROM app.vis_entities WHERE project_id = $1 AND id = $2", [a.p, a.ent]);
      expect(await s.count(a.p)).toBe(0);
    });
    it("market_events refuses an unknown kind", async () => {
      const { p, ent } = await project();
      await expect(pool!.query("INSERT INTO app.market_events (id, project_id, kind, entity_id, evidence_id, source_id, day, url_hash, feed_id, created_at) VALUES ($1,$2,'bogus',$3,'e','s','2026-11-20','h','f',now())", [`evt_${"a".repeat(20)}`, p, ent])).rejects.toThrow(/market_events_kind_check/);
    });
  });

  afterAll(async () => {
    await pool!.query("DELETE FROM app.market_events WHERE project_id = ANY($1)", [created]);
    await pool!.query("DELETE FROM app.vis_entities WHERE project_id = ANY($1)", [created]);
    await pool!.query("DELETE FROM app.evidence WHERE project_id = ANY($1)", [created]);
    await pool!.query("DELETE FROM app.ledger_sources WHERE project_id = ANY($1)", [created]);
    await pool!.query("DELETE FROM app.project_leases WHERE project_id = ANY($1)", [created]);
    await pool!.end();
  });
});
