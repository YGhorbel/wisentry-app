// Contract tests for the AI referral (GA4) and AI crawler (log upload) stores: the same cases run on the memory store and on Postgres (0030 to 0032).
// The Postgres half needs DATABASE_URL and the migrated schema (npm run db:migrate); without it, it is skipped.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import type { CrawlerRow, ReferralRow } from "../src/traffic/classify";
import { memGa4Store, type Ga4Store } from "../src/traffic/ga4/store";
import { pgGa4Store } from "../src/traffic/ga4/store-pg";
import { memCrawlerStore, type CrawlerStore } from "../src/traffic/logs/store";
import { pgCrawlerStore } from "../src/traffic/logs/store-pg";

const rid = () => Math.random().toString(36).slice(2, 10);
const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const created: string[] = [];
const fresh = () => { const p = `pgtest-tr-${rid()}`; created.push(p); return p; };

const ref = (day: string, path: string, name: string, visits: number, vendor = "OpenAI"): ReferralRow => ({ day, path, kind: "referral", vendor, name, visits });
const bot = (day: string, path: string, name: string, claimed: number, verified: number, purpose: CrawlerRow["purpose"] = "search"): CrawlerRow => ({ day, path, kind: "crawler", vendor: "OpenAI", name, purpose, claimed, verified });

function ga4Contract(name: string, make: () => Ga4Store) {
  describe(name, () => {
    it("round-trips rows in day, path, assistant order", async () => {
      const s = make(), p = fresh();
      await s.replaceWindow(p, "2026-11-01", "2026-11-03", [ref("2026-11-02", "/b", "ChatGPT", 3), ref("2026-11-01", "/z", "Perplexity", 1, "Perplexity"), ref("2026-11-01", "/a", "ChatGPT", 5)]);
      expect(await s.list(p, "2026-11-01", "2026-11-03")).toEqual([ref("2026-11-01", "/a", "ChatGPT", 5), ref("2026-11-01", "/z", "Perplexity", 1, "Perplexity"), ref("2026-11-02", "/b", "ChatGPT", 3)]);
    });
    it("a refresh replaces the whole window, so a day that dropped out disappears, and leaves days outside it alone", async () => {
      const s = make(), p = fresh();
      await s.replaceWindow(p, "2026-11-01", "2026-11-05", [ref("2026-11-01", "/a", "ChatGPT", 1), ref("2026-11-04", "/a", "ChatGPT", 2), ref("2026-11-05", "/a", "ChatGPT", 9)]);
      await s.replaceWindow(p, "2026-11-04", "2026-11-05", [ref("2026-11-05", "/a", "ChatGPT", 4)]);
      expect((await s.list(p, "2026-11-01", "2026-11-05")).map((r) => `${r.day}:${r.visits}`)).toEqual(["2026-11-01:1", "2026-11-05:4"]);
    });
    it("list honours both ends of the range", async () => {
      const s = make(), p = fresh();
      await s.replaceWindow(p, "2026-11-01", "2026-11-05", [1, 2, 3, 4, 5].map((d) => ref(`2026-11-0${d}`, "/a", "ChatGPT", d)));
      expect((await s.list(p, "2026-11-02", "2026-11-04")).map((r) => r.visits)).toEqual([2, 3, 4]);
    });
    it("keeps projects apart", async () => {
      const s = make(), a = fresh(), b = fresh();
      await s.replaceWindow(a, "2026-11-01", "2026-11-01", [ref("2026-11-01", "/a", "ChatGPT", 1)]);
      await s.replaceWindow(b, "2026-11-01", "2026-11-01", []);
      expect(await s.list(a, "2026-11-01", "2026-11-01")).toHaveLength(1);
      expect(await s.list(b, "2026-11-01", "2026-11-01")).toEqual([]);
    });
    it("remembers the last pull per project and overwrites it", async () => {
      const s = make(), p = fresh();
      expect(await s.lastPull(p)).toBeUndefined();
      await s.recordPull(p, "2026-10-01", "2026-10-28", "2026-11-17T06:00:00.000Z");
      await s.recordPull(p, "2026-10-02", "2026-10-29", "2026-11-18T06:00:00.000Z");
      expect(await s.lastPull(p)).toEqual({ pulledAt: "2026-11-18T06:00:00.000Z", startDate: "2026-10-02", endDate: "2026-10-29" });
      expect(await s.lastPull(fresh())).toBeUndefined();
    });
    it("rejects an empty or oversized project id", async () => {
      const s = make();
      await expect(s.list("", "2026-11-01", "2026-11-02")).rejects.toThrow("invalid project id");
      await expect(s.recordPull("x".repeat(201), "2026-11-01", "2026-11-02", "2026-11-02T00:00:00.000Z")).rejects.toThrow("invalid project id");
    });
  });
}

function crawlerContract(name: string, make: () => CrawlerStore) {
  describe(name, () => {
    it("round-trips rows in day, path, bot order", async () => {
      const s = make(), p = fresh();
      await s.replaceDays(p, ["2026-11-01", "2026-11-02"], [bot("2026-11-02", "/a", "GPTBot", 3, 1, "training"), bot("2026-11-01", "/b", "OAI-SearchBot", 2, 0), bot("2026-11-01", "/a", "OAI-SearchBot", 1, 1)]);
      expect(await s.list(p, "2026-11-01", "2026-11-02")).toEqual([bot("2026-11-01", "/a", "OAI-SearchBot", 1, 1), bot("2026-11-01", "/b", "OAI-SearchBot", 2, 0), bot("2026-11-02", "/a", "GPTBot", 3, 1, "training")]);
    });
    it("an upload replaces every day it covers, even a day with no rows, and leaves other days alone", async () => {
      const s = make(), p = fresh();
      await s.replaceDays(p, ["2026-11-01", "2026-11-02", "2026-11-03"], [bot("2026-11-01", "/a", "GPTBot", 1, 0), bot("2026-11-02", "/a", "GPTBot", 2, 0), bot("2026-11-03", "/a", "GPTBot", 3, 0)]);
      await s.replaceDays(p, ["2026-11-01", "2026-11-02"], [bot("2026-11-02", "/a", "GPTBot", 7, 7)]);
      expect((await s.list(p, "2026-11-01", "2026-11-03")).map((r) => `${r.day}:${r.claimed}/${r.verified}`)).toEqual(["2026-11-02:7/7", "2026-11-03:3/0"]);
    });
    it("keeps projects apart", async () => {
      const s = make(), a = fresh(), b = fresh();
      await s.replaceDays(a, ["2026-11-01"], [bot("2026-11-01", "/a", "GPTBot", 1, 0)]);
      await s.replaceDays(b, ["2026-11-01"], []);
      expect(await s.list(a, "2026-11-01", "2026-11-01")).toHaveLength(1);
      expect(await s.list(b, "2026-11-01", "2026-11-01")).toEqual([]);
    });
    it("rejects an empty or oversized project id", async () => {
      const s = make();
      await expect(s.replaceDays("", [], [])).rejects.toThrow("invalid project id");
      await expect(s.list("x".repeat(201), "2026-11-01", "2026-11-02")).rejects.toThrow("invalid project id");
    });
  });
}

ga4Contract("ga4 store (memory)", memGa4Store);
crawlerContract("crawler store (memory)", memCrawlerStore);

describe.skipIf(!pool)("postgres traffic stores (needs DATABASE_URL and the migrated schema)", () => {
  ga4Contract("ga4 store (postgres)", () => pgGa4Store(pool!));
  crawlerContract("crawler store (postgres)", () => pgCrawlerStore(pool!));

  describe("postgres-only behaviour", () => {
    it("ga4: a failed replace rolls back and keeps the old rows", async () => {
      const p = fresh(), s = pgGa4Store(pool!);
      await s.replaceWindow(p, "2026-11-01", "2026-11-01", [ref("2026-11-01", "/a", "ChatGPT", 1)]);
      await expect(s.replaceWindow(p, "2026-11-01", "2026-11-01", [ref("2026-11-01", "/a", "ChatGPT", -1)])).rejects.toThrow();
      expect((await s.list(p, "2026-11-01", "2026-11-01"))[0]!.visits).toBe(1);
    });
    it("ga4: duplicate keys in one refresh collapse to the last count, and long paths are cut to 2000", async () => {
      const p = fresh(), s = pgGa4Store(pool!);
      await s.replaceWindow(p, "2026-11-01", "2026-11-01", [ref("2026-11-01", "/a", "ChatGPT", 1), ref("2026-11-01", "/a", "ChatGPT", 6), ref("2026-11-01", `/${"x".repeat(2500)}`, "ChatGPT", 1)]);
      const rows = await s.list(p, "2026-11-01", "2026-11-01");
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.path === "/a")!.visits).toBe(6);
      expect(rows.some((r) => r.path.length === 2000)).toBe(true);
    });
    it("crawler: a failed upload rolls back and keeps the old rows", async () => {
      const p = fresh(), s = pgCrawlerStore(pool!);
      await s.replaceDays(p, ["2026-11-01"], [bot("2026-11-01", "/a", "GPTBot", 1, 0)]);
      await expect(s.replaceDays(p, ["2026-11-01"], [bot("2026-11-01", "/a", "GPTBot", 1, 0, "bogus" as never)])).rejects.toThrow();
      expect((await s.list(p, "2026-11-01", "2026-11-01"))).toHaveLength(1);
    });
    it("the schema keeps no user, ip or raw line column", async () => {
      const r = await pool!.query("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'app' AND table_name IN ('ai_referral_daily','ai_crawler_daily','ai_referral_pulls')");
      expect(r.rows.map((x) => x.column_name).filter((c) => /ip|user|agent|line|session|host|email/i.test(c))).toEqual([]);
    });
  });

  afterAll(async () => {
    for (const t of ["ai_referral_daily", "ai_crawler_daily", "ai_referral_pulls"]) await pool!.query(`DELETE FROM app.${t} WHERE project_id = ANY($1)`, [created]);
    await pool!.end();
  });
});
