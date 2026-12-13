import dns from "node:dns";
import net from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fixture from "../fixtures/monitor/vis-cells.json";
import { eventCandidates, ingestFeeds, memoryEventStore } from "../src/feeds/events";
import { loadManifest } from "../src/feeds/manifest";
import { memoryInboxStore } from "../src/inbox/store";
import { memoryLeases } from "../src/lease";
import { routeAlertToInbox } from "../src/monitor/inbox";
import { memoryObservationStore } from "../src/monitor/observations";
import { runMonitor, type MonitorDeps } from "../src/monitor/run";
import { memoryMonitorStore } from "../src/monitor/run-store";
import { memoryThemeStore } from "../src/monitor/store";
import { memoryLedgerStore } from "../src/ledger/store";
import type { DailyCell } from "../src/visibility/types";
import { loadGolden } from "../fixtures/insights/load";
import { addTextPosts } from "./helpers/monitor-fakes";
import { bagOfWordsEmbedder } from "./helpers/insight-fakes";

/**
 * Step J exit check (roadmap row J): an alert is raised from REPLAYED data, end to end, with the network blocked.
 * Three simulated days. Posts are the synthetic "pet" niche's evidence texts, spread over days and forums; the visibility counts and the feed are
 * saved fixtures; embeddings come from the deterministic bag-of-words embedder. Nothing here can reach the network: fetch, sockets and DNS throw.
 */
const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (() => { throw new Error("network disabled in test"); }) as typeof fetch;
  vi.spyOn(net.Socket.prototype, "connect").mockImplementation(() => { throw new Error("network disabled in test"); });
  vi.spyOn(dns, "lookup").mockImplementation((() => { throw new Error("network disabled in test"); }) as never);
  vi.spyOn(dns.promises, "lookup").mockImplementation((() => Promise.reject(new Error("network disabled in test"))) as never);
  process.env.MONITOR_THEME_MATCH_SIM = "0.5"; // the bag-of-words test vectors are weaker than Cohere's; the real value is set on real vectors
});
afterAll(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); delete process.env.MONITOR_THEME_MATCH_SIM; });

describe("the network is really blocked", () => {
  it("fetch, sockets and DNS fail", async () => {
    expect(() => fetch("http://example.com")).toThrow(/network disabled/);
    expect(() => net.connect(80, "127.0.0.1")).toThrow(/network disabled/);
    await expect(dns.promises.lookup("example.com")).rejects.toThrow(/network disabled/);
  });
});

const D1 = "2026-11-14", D2 = "2026-11-15", D3 = "2026-11-16", D4 = "2026-11-17";
const feedOn = (day: string, items: string[]) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Synthetic</title>${items.map((t, i) => `<item><title>${t}</title><link>https://news.example/${day}/${i}</link><pubDate>${new Date(`${day}T08:00:00Z`).toUTCString()}</pubDate><description>${t}</description></item>`).join("")}</channel></rss>`;

function build() {
  const ledger = memoryLedgerStore(), themes = memoryThemeStore(), store = memoryMonitorStore(), events = memoryEventStore(), inbox = memoryInboxStore();
  let now = new Date(`${D1}T09:00:00Z`);
  const posts = new Map<string, string[]>(); // project -> evidence ids
  let feedXml = feedOn(D1, ["A bakery opens downtown"]);
  const entities = [{ id: "ent_brand", kind: "brand" as const, name: "Brand", aliases: [], domains: [], enabled: true }, { id: "ent_rival", kind: "competitor" as const, name: "Rival", aliases: [], domains: [], enabled: true }];
  const embedder = bagOfWordsEmbedder();
  const clock = () => now;
  const deps: MonitorDeps = {
    ledger, themes, obs: memoryObservationStore(), store, leases: memoryLeases(), clock, embedder,
    vis: { readRollups: async (_p, from) => (fixture.cells as DailyCell[]).filter((c) => c.day >= from), listEntities: async () => entities as never },
    pending: async (p, limit, space) => {
      if (!space) return [];
      const ids = posts.get(p) ?? [];
      const have = await ledger.getVectors(p, ids, space), taken = await themes.assignedIds(p, ids);
      return ids.filter((i) => have.has(i) && !taken.has(i)).slice(0, limit);
    },
    ingest: (p) => ingestFeeds({ ledger, events, clock, feeds: loadManifest([{ id: "news", url: "https://news.example/feed.xml", termsStatus: "cleared", termsCheckedOn: "2026-11-13" }]), getText: async () => feedXml, entities: async () => entities }, p),
    events: eventCandidates(events),
    route: routeAlertToInbox(inbox, clock),
  };
  return {
    deps, ledger, store, inbox, events,
    day: (d: string) => { now = new Date(`${d}T09:00:00Z`); },
    feed: (x: string) => { feedXml = x; },
    addPosts: async (p: string, ps: Parameters<typeof addTextPosts>[2]) => { posts.set(p, [...(posts.get(p) ?? []), ...(await addTextPosts(ledger, p, ps))]); },
  };
}

describe("Step J exit check: an alert from replayed data (three days, network blocked)", () => {
  it("raises exactly the expected alerts on day 3, none before, none twice, and none for another project", async () => {
    const w = build();
    const pet = loadGolden("pet");
    const text = Object.fromEntries(pet.evidence.map((e) => [e.key, e.quote]));
    const P = "test-exit-a", Q = "test-exit-b";
    const run = (p: string) => runMonitor(w.deps, { projectId: p, trigger: "schedule" });

    // Day 1: the first posts about one topic arrive (two from one forum). The first run records the starting state.
    for (const p of [P, Q]) await w.addPosts(p, [{ text: text.e01!, day: D1, host: "forum-a.example" }, { text: text.e02!, day: D1, host: "forum-a.example" }, { text: text.e03!, day: D1, host: "forum-b.example" }]);
    w.day(D1);
    const d1 = await run(P);
    expect(d1).toMatchObject({ status: "done" });
    expect(d1.counts).toMatchObject({ embedded: 3, themes_created: 1, baseline_run: 1 });
    expect(await w.store.listAlerts(P)).toEqual([]);

    // Day 2: one more post, from a third forum. Two days is not yet "recurring"; brand visibility has not yet fallen by 10 points.
    await w.addPosts(P, [{ text: text.e04!, day: D2, host: "forum-c.example" }]);
    w.day(D2);
    await run(P);
    expect(await w.store.listAlerts(P)).toEqual([]);

    // Day 3: a fourth forum posts; the saved visibility counts now show the brand 11 points down on last week; a feed names a tracked competitor.
    await w.addPosts(P, [{ text: text.e05!, day: D3, host: "forum-d.example" }]);
    w.feed(feedOn(D3, ["Rival raises $4M seed round for its pet camera", "A bakery opens downtown"]));
    w.day(D3);
    const d3 = await run(P);
    expect(d3).toMatchObject({ status: "done" });
    expect(d3.counts).toMatchObject({ alert_routed: 3, feed_event_funding: 1 });

    const alerts = await w.store.listAlerts(P);
    expect(alerts.map((a) => [a.rule, a.status, a.subjectKind]).sort()).toEqual([["competitor_event", "routed", "event"], ["theme_recurring", "routed", "theme"], ["visibility_drop", "routed", "entity"]]);
    const theme = alerts.find((a) => a.rule === "theme_recurring")!;
    expect(theme).toMatchObject({ day: D3, before: { days: 2, sources: 3 }, after: { days: 3, sources: 4, items14: 5 } });
    expect(alerts.find((a) => a.rule === "visibility_drop")).toMatchObject({ subjectId: "ent_brand", day: D3 });
    expect(alerts.find((a) => a.rule === "competitor_event")!.after).toMatchObject({ kind: "funding", entity: "ent_rival", amount: "$4M" });

    // Every alert cites only this project's evidence, and the cited rows exist there and nowhere else.
    for (const a of alerts) {
      const mine = await w.ledger.getEvidence(P, a.evidenceIds);
      expect(mine.size, a.rule).toBe(new Set(a.evidenceIds).size);
      expect((await w.ledger.getEvidence(Q, a.evidenceIds)).size, a.rule).toBe(0);
    }
    expect(theme.evidenceIds.length).toBeGreaterThan(0);

    // One inbox item each, ids and numbers only.
    const items = await w.inbox.list(P);
    expect(items.map((i) => i.gate)).toEqual(["alert", "alert", "alert"]);
    expect(JSON.stringify(items)).not.toMatch(/Rival raises|camera feeder|apartment/i);
    expect(await w.inbox.list(Q)).toEqual([]);

    // The same day again is a duplicate. The next day, nothing has changed, so nothing is raised again (the event is raised once ever).
    expect(await run(P)).toMatchObject({ status: "duplicate" });
    w.day(D4);
    const d4 = await run(P);
    expect(d4).toMatchObject({ status: "done" });
    expect(await w.store.listAlerts(P)).toHaveLength(3);
    expect(await w.inbox.list(P)).toHaveLength(3);

    // Another project that saw only the day-1 posts has its own state, no alerts, and a baseline.
    w.day(D1);
    expect(await run(Q)).toMatchObject({ status: "done" });
    expect(await w.store.listAlerts(Q)).toEqual([]);
  });
});
