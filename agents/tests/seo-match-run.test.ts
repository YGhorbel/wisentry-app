// Contract tests for the match store (memory always, Postgres when DATABASE_URL is set) and the runner, fakes only.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { memGscStore, type GscPull } from "../src/seo/gsc/store";
import { pgGscStore } from "../src/seo/gsc/store-pg";
import { memMatchStore, type MatchStore } from "../src/seo/match-store";
import { pgMatchStore } from "../src/seo/match-store-pg";
import { runPromptMatch } from "../src/seo/match-run";
import { MATCH_METHOD, type QueryMatch } from "../src/seo/match";

const rid = () => Math.random().toString(36).slice(2, 10);
const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const created: string[] = [];
const fresh = () => { const p = `pgtest-${rid()}`; created.push(p); return p; };

const row = (key: string, clicks: number) => ({ key, clicks, impressions: clicks * 10, ctr: 0.1, position: 4.5 });
const pull = (queries = [row("best crm startups", 9), row("acme login", 4), row("banana bread", 2)]): GscPull => ({
  siteUrl: "sc-domain:acme.io", startDate: "2026-10-21", endDate: "2026-11-17", pulledAt: "2026-11-17T12:00:00.000Z", queries, pages: [], sitemaps: [], inspections: [],
});
const m = (query: string, matched: boolean, o: Partial<QueryMatch> = {}): QueryMatch => ({ query, matched, score: matched ? 1 : 0.25, method: MATCH_METHOD, ...(matched ? { promptId: "prm_a" } : {}), ...o });

function contract(name: string, make: () => { store: MatchStore; newPull: (p: string) => Promise<string> }) {
  describe(name, () => {
    it("round-trips matched and unmatched rows, ordered by query", async () => {
      const { store, newPull } = make(), p = fresh(), id = await newPull(p);
      await store.replace(p, id, MATCH_METHOD, [m("b query", false), m("a query", true)]);
      expect(await store.list(p, id, MATCH_METHOD)).toEqual([m("a query", true), m("b query", false)]);
    });
    it("replace overwrites the earlier rows of that pull and method only", async () => {
      const { store, newPull } = make(), p = fresh(), id = await newPull(p);
      await store.replace(p, id, MATCH_METHOD, [m("old", true)]);
      await store.replace(p, id, "other_v9", [m("keep", false, { method: "other_v9" as never })]);
      await store.replace(p, id, MATCH_METHOD, [m("new", false)]);
      expect((await store.list(p, id, MATCH_METHOD)).map((r) => r.query)).toEqual(["new"]);
      expect(await store.list(p, id, "other_v9")).toHaveLength(1);
    });
    it("keeps projects apart and rejects an empty project id", async () => {
      const { store, newPull } = make(), a = fresh(), b = fresh(), id = await newPull(a);
      await store.replace(a, id, MATCH_METHOD, [m("q", true)]);
      expect(await store.list(b, id, MATCH_METHOD)).toEqual([]);
      await expect(store.replace("", id, MATCH_METHOD, [])).rejects.toThrow("invalid project id");
    });
  });
}

contract("match store (memory)", () => ({ store: memMatchStore(), newPull: async () => "gsc_abcdefghijklmnopqrst" }));

describe.skipIf(!pool)("match store (postgres, needs DATABASE_URL and the migrated schema)", () => {
  contract("match store (postgres)", () => ({ store: pgMatchStore(pool!), newPull: (p) => pgGscStore(pool!).save(p, pull()) }));
  it("deleting the pull deletes its matches", async () => {
    const p = fresh(), id = await pgGscStore(pool!).save(p, pull());
    await pgMatchStore(pool!).replace(p, id, MATCH_METHOD, [m("q", true)]);
    await pool!.query("DELETE FROM app.gsc_pulls WHERE project_id = $1", [p]);
    expect((await pool!.query("SELECT 1 FROM app.gsc_prompt_matches WHERE project_id = $1", [p])).rowCount).toBe(0);
  });
  afterAll(async () => { await pool!.query("DELETE FROM app.gsc_pulls WHERE project_id = ANY($1)", [created]); await pool!.end(); });
});

describe("runPromptMatch", () => {
  const prompt = (id: string, text: string, enabled = true) => ({ id, projectId: "p1", text, textHash: id, tags: [], systemTags: [], source: "user" as const, enabled });
  const brandEnt = { id: "ent_1", projectId: "p1", kind: "brand" as const, name: "Acme", domains: ["acme.io"], aliases: [], entityKey: "acme", source: "user" as const, enabled: true };
  const vis = (prompts = [prompt("prm_a", "What is the best CRM for startups?"), prompt("prm_off", "banana bread", false)]) => ({
    listPrompts: async () => prompts, listEntities: async () => [brandEnt],
  });

  it("matches the newest pull, stores every query, and reports unmatched ones with their numbers", async () => {
    const gsc = memGscStore(), matches = memMatchStore();
    await gsc.save("p1", pull());
    const r = await runPromptMatch({ projectId: "p1", gsc, vis: vis(), matches });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.method).toBe("token_overlap_v1");
    expect(r.matched).toEqual([expect.objectContaining({ query: "best crm startups", promptId: "prm_a", score: 1, clicks: 9, impressions: 90 })]);
    expect(r.unmatched.map((u) => u.query).sort()).toEqual(["acme login", "banana bread"]); // disabled prompt does not match
    expect(r.counts).toEqual({ queries: 3, matched: 1, unmatched: 2 });
    expect(await matches.list("p1", r.pullId, MATCH_METHOD)).toHaveLength(3);
  });
  it("is idempotent: a second run replaces, never duplicates", async () => {
    const gsc = memGscStore(), matches = memMatchStore();
    await gsc.save("p1", pull());
    await runPromptMatch({ projectId: "p1", gsc, vis: vis(), matches });
    const r = await runPromptMatch({ projectId: "p1", gsc, vis: vis(), matches });
    expect(r.status === "ok" && (await matches.list("p1", r.pullId, MATCH_METHOD)).length).toBe(3);
  });
  it("says no_pull without a pull", async () => {
    expect(await runPromptMatch({ projectId: "p1", gsc: memGscStore(), vis: vis(), matches: memMatchStore() })).toEqual({ status: "no_pull" });
  });
  it("with no enabled prompts still stores and lists every query as unmatched, flagged noPrompts", async () => {
    const gsc = memGscStore(), matches = memMatchStore();
    await gsc.save("p1", pull());
    const r = await runPromptMatch({ projectId: "p1", gsc, vis: vis([]), matches });
    if (r.status !== "ok") throw new Error(`expected ok, got ${r.status}`);
    expect(r.noPrompts).toBe(true);
    expect(r.matched).toEqual([]);
    expect(r.counts).toEqual({ queries: 3, matched: 0, unmatched: 3 });
    expect(r.unmatched.map((u) => [u.query, u.clicks, u.impressions]).sort()).toEqual([["acme login", 4, 40], ["banana bread", 2, 20], ["best crm startups", 9, 90]]);
    const rows = await matches.list("p1", r.pullId, MATCH_METHOD);
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toEqual({ query: row.query, matched: false, score: 0, method: MATCH_METHOD });
  });
  it("sets noPrompts false when prompts exist", async () => {
    const gsc = memGscStore();
    await gsc.save("p1", pull());
    const r = await runPromptMatch({ projectId: "p1", gsc, vis: vis(), matches: memMatchStore() });
    expect(r.status === "ok" && r.noPrompts).toBe(false);
  });
  it("rejects a bad project id at the boundary", async () => {
    await expect(runPromptMatch({ projectId: "", gsc: memGscStore(), vis: vis(), matches: memMatchStore() })).rejects.toThrow();
  });
});
