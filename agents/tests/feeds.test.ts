import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { eventCandidates, ingestFeeds, memoryEventStore, newEventId, pgEventStore, type EventStore, type IngestDeps, type MarketEvent } from "../src/feeds/events";
import { BANNED_HOSTS, FEED_MANIFEST, feedRefusal, isBannedHost, loadManifest, type FeedEntry } from "../src/feeds/manifest";
import { classifyEvent, extractFundingDetails, parseFeed, xmlText } from "../src/feeds/parse";
import { memoryLedgerStore, pgLedgerStore, type LedgerStore } from "../src/ledger/store";
import { isReasonId } from "../src/reasons";
import { pgVisStore } from "../src/visibility/store-pg";
import { newEntityId, type Entity } from "../src/visibility/types";
import { rid } from "./helpers/monitor-fakes";

const rss = readFileSync(new URL("../fixtures/feeds/news.rss.xml", import.meta.url), "utf8");
const atom = readFileSync(new URL("../fixtures/feeds/blog.atom.xml", import.meta.url), "utf8");
const NOW = new Date("2026-11-20T09:00:00Z");

describe("feed parser (port of career-ops parseRssItems)", () => {
  it("reads RSS items: CDATA, escaped HTML, dates and categories", () => {
    const items = parseFeed(rss);
    expect(items).toHaveLength(5);
    expect(items[0]).toMatchObject({ title: "Rivalco raises $12M Series A to expand its meal kits", url: "https://news.example/2026/11/rivalco-series-a?utm_source=rss", publishedDay: "2026-11-17", categories: ["Funding"] });
    expect(items[0]!.text).toContain("closed a $12M round led by Example Capital.");
    expect(items[0]!.text).not.toMatch(/[<>]/);
  });
  it("reads Atom entries: the alternate link wins, doubly escaped HTML is unwrapped, a bad date is just absent", () => {
    const [a, b] = parseFeed(atom);
    expect(a).toMatchObject({ url: "https://blog.example/posts/rivalco-weekly-box", publishedDay: "2026-11-19" });
    expect(a!.text).toContain("introduced a new weekly box today.");
    expect(a!.text).not.toMatch(/[<>]/);
    expect(b).toMatchObject({ url: "https://blog.example/posts/bad-date" });
    expect(b!.publishedDay).toBeUndefined();
  });
  it("keeps an item with a title and no link (the url is empty), drops one with neither, and refuses non-web links", () => {
    const items = parseFeed(rss);
    expect(items[4]).toMatchObject({ title: "Item without a link, only a title", url: "" });
    expect(parseFeed("<rss><channel><item><description>x</description></item></channel></rss>")).toEqual([]);
    expect(parseFeed("<rss><item><title>t</title><link>javascript:alert(1)</link></item></rss>")[0]!.url).toBe("");
    expect(parseFeed("not xml at all")).toEqual([]);
  });
  it("xmlText decodes numeric entities safely", () => {
    expect(xmlText("Caf&#233; &#x26; Co &#9999999999;")).toContain("Café & Co");
  });
  it("funding details and event kinds", () => {
    expect(extractFundingDetails("Acme raises $12M Series A")).toEqual({ amount: "$12M", round: "Series A" });
    expect(extractFundingDetails("nothing here")).toEqual({ amount: "", round: "" });
    expect(classifyEvent("Rivalco raises $12M Series A")).toBe("funding");
    expect(classifyEvent("Rivalco raises prices on its plans")).toBe("pricing");
    expect(classifyEvent("Rivalco launches a new weekly box")).toBe("launch");
    expect(classifyEvent("Rivalco opens an office")).toBe("other");
  });
});

describe("feed manifest (terms per feed, rule R5)", () => {
  const ok: FeedEntry = { id: "news", url: "https://news.example/feed.xml", termsStatus: "cleared", termsCheckedOn: "2026-11-20" };
  it("ships empty: no feed is read until the founder clears one", () => { expect(FEED_MANIFEST).toEqual([]); });
  it("refuses platforms we never read, by host and by subdomain, and lookalikes are fine", () => {
    for (const u of ["https://www.reddit.com/r/x/.rss", "https://old.reddit.com/r/x.rss", "https://x.com/a/rss", "https://nitter.twitter.com/a", "https://redd.it/abc"]) expect(isBannedHost(u), u).toBe(true);
    expect(isBannedHost("https://notreddit.com/feed")).toBe(false);
    expect(isBannedHost("not a url")).toBe(true);
    expect(BANNED_HOSTS).toContain("reddit.com");
    expect(() => loadManifest([{ ...ok, url: "https://www.reddit.com/r/x/.rss" }])).toThrow(/never read/);
  });
  it("checks a manifest when it loads", () => {
    expect(loadManifest([ok])).toEqual([ok]);
    expect(() => loadManifest([{ ...ok, url: "http://news.example/feed" }])).toThrow(/https/);
    expect(() => loadManifest([ok, ok])).toThrow(/twice/);
    expect(() => loadManifest([{ ...ok, id: "Bad Id" }])).toThrow(/slug/);
    expect(() => loadManifest([{ ...ok, termsCheckedOn: undefined }])).toThrow(/date of its terms check/);
    expect(loadManifest([{ ...ok, termsStatus: "pending", termsCheckedOn: undefined }])).toHaveLength(1);
  });
  it("only a cleared feed can be read, and the refusal is a registered reason id", () => {
    expect(feedRefusal(ok)).toBeUndefined();
    expect(feedRefusal({ ...ok, termsStatus: "pending" })).toBe("feed_terms_blocked");
    expect(feedRefusal({ ...ok, termsStatus: "blocked" })).toBe("feed_terms_blocked");
    expect(feedRefusal({ ...ok, url: "https://x.com/feed" })).toBe("feed_platform_banned");
    for (const id of ["feed_terms_blocked", "feed_platform_banned", "feed_unreadable", "no_competitors", "no_url"]) expect(isReasonId(id)).toBe(true);
  });
});

type Ent = Pick<Entity, "id" | "kind" | "name" | "aliases" | "domains" | "enabled">;
const memEntities = (): Ent[] => [
  { id: newEntityId(), kind: "brand", name: "Lumen", aliases: [], domains: ["lumen.example"], enabled: true },
  { id: newEntityId(), kind: "competitor", name: "Rivalco", aliases: [], domains: ["rivalco.example"], enabled: true },
  { id: newEntityId(), kind: "competitor", name: "Bakery", aliases: [], domains: [], enabled: false },
];
type Made = { ledger: LedgerStore; events: EventStore; project: () => string; entities: (project: string) => Promise<Ent[]> };
function world(m: Made, feeds: FeedEntry[], texts: Record<string, string>) {
  const { ledger, events } = m;
  const reads: string[] = [];
  const deps: IngestDeps = { ledger, events, feeds, clock: () => NOW, entities: (p) => m.entities(p), getText: async (u) => { reads.push(u); if (!(u in texts)) throw new Error("not found"); return texts[u]!; } };
  return { deps, reads };
}
const cleared = (id: string, url: string): FeedEntry => ({ id, url, termsStatus: "cleared", termsCheckedOn: "2026-11-20" });

function ingestSuite(name: string, make: () => Made) {
  describe(`${name} ingestion (replayed feeds, no network)`, () => {
    it("stores one event per article that names a tracked competitor, with its evidence", async () => {
      const m = make(); const p = m.project();
      const { deps } = world(m, [cleared("news", "https://news.example/feed.xml")], { "https://news.example/feed.xml": rss });
      const r = await ingestFeeds(deps, p);
      expect(r.counts).toMatchObject({ event_funding: 1, event_pricing: 1, no_candidate: 1, injection_blocked: 1, no_url: 1 });
      expect(r.created).toHaveLength(2);
      const rival = (await m.entities(p)).find((e) => e.kind === "competitor" && e.enabled)!.id;
      const evs = await m.events.recent(p, "2026-11-01");
      expect(evs.map((e) => [e.kind, e.entityId, e.day]).sort()).toEqual([["funding", rival, "2026-11-17"], ["pricing", rival, "2026-11-18"]]);
      const funding = evs.find((e) => e.kind === "funding")!;
      expect(funding).toMatchObject({ amount: "$12M", round: "Series A", feedId: "news" });
      const ev = (await m.ledger.getEvidence(p, [funding.evidenceId])).get(funding.evidenceId)!;
      expect(ev.quote).toContain("Rivalco raises $12M");
      expect(ev.publishedAt).toBe("2026-11-17T00:00:00.000Z");
      expect((await m.ledger.getEvidence("someone-else", [funding.evidenceId])).size).toBe(0);
    });
    it("stores each article as a news source, so the monitor can tell it from a community post", async () => {
      const m = make(); const p = m.project();
      const { deps } = world(m, [cleared("news", "https://news.example/feed.xml")], { "https://news.example/feed.xml": rss });
      await ingestFeeds(deps, p);
      const ids = (await m.events.recent(p, "2026-11-01")).map((e) => e.sourceId);
      expect(ids).toHaveLength(2);
      const srcs = await m.ledger.getSources(p, ids);
      expect([...srcs.values()].map((s) => s.sourceType)).toEqual(["news", "news"]);
    });
    it("reading the same feed again adds nothing", async () => {
      const m = make(); const p = m.project();
      const { deps } = world(m, [cleared("news", "https://news.example/feed.xml")], { "https://news.example/feed.xml": rss });
      await ingestFeeds(deps, p);
      const again = await ingestFeeds(deps, p);
      expect(again.created).toEqual([]);
      expect(again.counts.already_present).toBe(2);
      expect(await m.events.recent(p, "2026-11-01")).toHaveLength(2);
    });
    it("a feed that is not cleared, or is on a banned platform, is never fetched", async () => {
      const m = make(); const p = m.project();
      const feeds: FeedEntry[] = [{ id: "pending", url: "https://news.example/feed.xml", termsStatus: "pending" }, { id: "blocked", url: "https://blog.example/feed", termsStatus: "blocked", termsCheckedOn: "2026-11-20" }, { id: "rd", url: "https://www.reddit.com/r/x/.rss", termsStatus: "cleared", termsCheckedOn: "2026-11-20" }];
      const { deps, reads } = world(m, feeds, {});
      const r = await ingestFeeds(deps, p);
      expect(reads).toEqual([]);
      expect(r.counts).toEqual({ feed_terms_blocked: 2, feed_platform_banned: 1 });
    });
    it("an unreadable feed or an empty one is counted and the others go on", async () => {
      const m = make(); const p = m.project();
      const { deps } = world(m, [cleared("gone", "https://gone.example/feed"), cleared("empty", "https://empty.example/feed"), cleared("blog", "https://blog.example/feed")], { "https://empty.example/feed": "<rss></rss>", "https://blog.example/feed": atom });
      const r = await ingestFeeds(deps, p);
      expect(r.counts).toMatchObject({ feed_unreadable: 2, event_launch: 1 });
    });
    it("without a tracked competitor nothing is read", async () => {
      const m = make(); const p = m.project();
      const { deps, reads } = world(m, [cleared("news", "https://news.example/feed.xml")], { "https://news.example/feed.xml": rss });
      deps.entities = async () => (await m.entities(p)).filter((e) => e.kind === "brand");
      expect((await ingestFeeds(deps, p)).counts).toEqual({ no_competitors: 1 });
      expect(reads).toEqual([]);
    });
    it("events are turned into one candidate each, raised once ever", async () => {
      const m = make(); const p = m.project();
      const { deps } = world(m, [cleared("news", "https://news.example/feed.xml")], { "https://news.example/feed.xml": rss });
      await ingestFeeds(deps, p);
      const cands = await eventCandidates(m.events)(p, "2026-11-20");
      expect(cands).toHaveLength(2);
      expect(cands[0]).toMatchObject({ rule: "competitor_event", subjectKind: "event", once: true });
      const rivalId = (await m.entities(p)).find((e) => e.kind === "competitor" && e.enabled)!.id;
      expect(cands.find((c) => c.after.kind === "funding")!.after).toMatchObject({ entity: rivalId, amount: "$12M", round: "Series A" });
      expect(cands.every((c) => c.evidenceIds.length === 1)).toBe(true);
      expect(await eventCandidates(m.events)(p, "2026-12-30")).toEqual([]); // older than 14 days
      expect(await eventCandidates(m.events)(m.project(), "2026-11-20")).toEqual([]); // another project
    });
  });
}

ingestSuite("memory", () => { const byProject = new Map<string, Ent[]>(); return { ledger: memoryLedgerStore(), events: memoryEventStore(), project: () => `test-feed-${rid()}`, entities: async (p) => byProject.get(p) ?? byProject.set(p, memEntities()).get(p)! }; });

describe("event store", () => {
  it("the same article is stored once", async () => {
    const s = memoryEventStore();
    const e: MarketEvent & { now: Date } = { id: newEventId(), projectId: "p", kind: "launch", entityId: "ent_x", evidenceId: "ev", sourceId: "src", day: "2026-11-20", urlHash: "h", feedId: "f", now: NOW };
    expect(await s.add(e)).toEqual({ created: true });
    expect(await s.add({ ...e, id: newEventId() })).toEqual({ created: false });
  });
});

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const made: string[] = [];
describe.skipIf(!pool)("market events (postgres; needs DATABASE_URL and the migrated schema)", () => {
  ingestSuite("pg", () => {
    const byProject = new Map<string, Ent[]>(); const vis = pgVisStore(pool!);
    return {
      ledger: pgLedgerStore(pool!), events: pgEventStore(pool!), project: () => { const p = `test-feed-${rid()}`; made.push(p); return p; },
      entities: async (p) => {
        if (byProject.has(p)) return byProject.get(p)!;
        const ents = memEntities();
        for (const e of ents) await vis.saveEntity({ ...e, projectId: p, entityKey: e.name.toLowerCase(), source: "user" });
        byProject.set(p, ents); return ents;
      },
    };
  });
  afterAll(async () => {
    for (const t of ["market_events", "vis_entities"]) await pool!.query(`DELETE FROM app.${t} WHERE project_id = ANY($1)`, [made]);
    await pool!.query("DELETE FROM app.evidence WHERE project_id = ANY($1)", [made]);
    await pool!.query("DELETE FROM app.ledger_sources WHERE project_id = ANY($1)", [made]);
    await pool!.end();
  });
});
