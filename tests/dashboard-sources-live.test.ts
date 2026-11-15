import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createLiveSource } from "@/server/dashboard/live";

const cfg = { baseUrl: "http://agents.local:4111", token: "tok_secret_value_1234567890", timeoutMs: 50 };
const SESSION = { userId: "dev-user", projectId: "dev-project" };
const NOW = () => new Date("2026-11-11T08:00:00Z");
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
const q = { projectId: "dev-project", range: 30 as const, model: "all" as const };
const counts = (o: object) => ({ brand: 0, competitor: 0, social: 0, institutional: 0, reviews: 0, other: 0, ...o });
const win = { from: "2026-10-13", to: "2026-11-11", days: 30 };

const citations = {
  today: "2026-11-11", lastRunAt: "2026-11-10T07:05:00.000Z", window: win, answers: 4, answersWithCitations: 3, total: 6,
  domains: [
    { domain: "byrdie.com", count: 3, share: 0.5, category: "other", changePercent: 0, exampleTitle: "Best serums" },
    { domain: "halo.example", count: 1, share: 0.1667, category: "competitor", changePercent: null },
    { domain: "lumen.example", count: 1, share: 0.1667, category: "brand", changePercent: null },
    { domain: "reddit.com", count: 1, share: 0.1667, category: "social", changePercent: 50, exampleTitle: "Thread" },
  ],
  urls: [{ url: "https://byrdie.com/best", title: "Best serums", domain: "byrdie.com", count: 2, category: "other", promptCount: 2, avgPosition: 1.5, isNew: false }],
  categories: [
    { key: "brand", count: 1, share: 0.1667 }, { key: "competitor", count: 1, share: 0.1667 }, { key: "social", count: 1, share: 0.1667 },
    { key: "institutional", count: 0, share: 0 }, { key: "reviews", count: 0, share: 0 }, { key: "other", count: 3, share: 0.5 },
  ],
  byDay: [{ day: "2026-11-09", count: 3 }, { day: "2026-11-10", count: 3 }],
  byDayCategory: [{ day: "2026-11-09", counts: counts({ competitor: 1, other: 2 }) }, { day: "2026-11-10", counts: counts({ brand: 1, social: 1, other: 1 }) }],
};
const gaps = {
  today: "2026-11-11", lastRunAt: "2026-11-10T07:05:00.000Z",
  contentGaps: [
    { id: "p1", value: "best serum", competitorCitationCount: 3, brandCitationCount: 0, uniqueCompetitors: 2, brandAbsent: true },
    { id: "p2", value: "lumen vs halo", competitorCitationCount: 1, brandCitationCount: 1, uniqueCompetitors: 1, brandAbsent: false },
  ],
  whatsChanged: {
    newUrls: [{ url: "https://allure.com/a", domain: "allure.com", count: 2, promptCount: 2, category: "other" }],
    droppedUrls: [{ url: "https://glamour.com/x", domain: "glamour.com", previousCount: 1, currentCount: 0, category: "other" }],
    newDomains: [{ domain: "allure.com", count: 2, category: "other" }],
    droppedDomains: [{ domain: "glamour.com", previousCount: 1, category: "other" }],
  },
};
const word = (w: string, count: number, sharePct: number, isStop = false) => ({ word: w, count, sharePct, isStop });
const searches = {
  today: "2026-11-11", lastRunAt: "2026-11-10T07:05:00.000Z",
  stats: { totalRuns: 5, fanoutRuns: 3, avgQueriesPerFanoutRun: 1.3, byModel: [{ model: "ChatGPT", engineId: "chatgpt", fanoutRuns: 2, unknown: 0 }, { model: "Claude", engineId: "claude", fanoutRuns: 0, unknown: 1 }] },
  prompts: [{ id: "p1", text: "best serum", queries: 3, avg: 1.5, fanoutRuns: 2, variations: [{ query: "best vitamin c serum", count: 2 }] }],
  topQueries: [{ query: "lumen serum review", prompts: 2, runs: 2, promptRefs: [{ promptId: "p1", promptValue: "best serum", runs: 1 }] }],
  terms: [{ term: "serum", count: 3 }],
  wordChanges: { added: [word("reddit", 1, 33)], preserved: [word("vitamin", 2, 67)], dropped: [word("what", 2, 67, true)] },
};
const route = (url: string): Response => (url.includes("/visibility/citations") ? res(200, citations) : url.includes("/visibility/gaps") ? res(200, gaps) : url.includes("/visibility/searches") ? res(200, searches) : res(404, {}));
const live = (fn: (url: string) => Response = route) => {
  const urls: string[] = [];
  const src = createLiveSource({ cfg, session: SESSION, now: NOW, fetchFn: (async (u: string) => { urls.push(u); return fn(u); }) as unknown as typeof fetch });
  return { src, urls };
};

describe("live sources", () => {
  it("builds the Sources view from the citation and gap counts and marks it live, not sample", async () => {
    const { src, urls } = live();
    const r = await src.sources(q);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r).toMatchObject({ mode: "live", isSample: false, asOf: "2026-11-10T07:05:00.000Z" });
    expect(urls.sort()).toEqual(["http://agents.local:4111/visibility/citations?range=30", "http://agents.local:4111/visibility/gaps?range=30"]);
    expect(r.data.domains.map((d) => [d.domain, d.count, d.share, d.category, d.changePercent, d.exampleTitle])).toEqual([
      ["byrdie.com", 3, 0.5, "other", 0, "Best serums"], ["halo.example", 1, 0.17, "competitor", null, "halo.example"], ["lumen.example", 1, 0.17, "brand", null, "lumen.example"], ["reddit.com", 1, 0.17, "social", 50, "Thread"],
    ]);
    expect(r.data.urls[0]).toMatchObject({ url: "https://byrdie.com/best", avgPosition: 1.5, promptCount: 2, isNew: false, pageType: "other" });
    expect(r.data.categories.map((c) => c.key)).toEqual(["brand", "competitor", "editorial", "reviews", "social", "institutional", "other"]);
    expect(r.data.categories.find((c) => c.key === "editorial")).toMatchObject({ share: 0, label: "Editorial" });
    expect(r.data.categories.find((c) => c.key === "other")?.share).toBe(0.5);
    expect(r.data.whatsChanged.newDomains).toEqual([{ domain: "allure.com", count: 2, category: "other" }]);
  });
  it("lists only prompts where the brand is never cited as content gaps", async () => {
    const r = await live().src.sources(q);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.data.contentGaps).toEqual([{ id: "p1", value: "best serum", competitorCitationCount: 3, uniqueCompetitors: 2 }]);
  });
  it("charts shares only for days that have citations", async () => {
    const r = await live().src.sources(q);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.data.trend).toEqual([{ date: "2026-11-09", brand: 0, other: 100 }, { date: "2026-11-10", brand: 33.3, other: 66.7 }]);
    expect(r.data.categoryTrend[1]).toEqual({ date: "2026-11-10", brand: 33.3, competitor: 0, editorial: 0, social: 33.3, institutional: 0, reviews: 0, other: 33.3 });
    expect(r.data.categoryTrend).toHaveLength(2);
  });
  it("leaves empty what the server does not count, and withholds opportunities", async () => {
    const r = await live().src.sources(q);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.data.pageTypes).toEqual([]);
    expect(r.data.pageTypeTrend).toEqual([]);
    expect(r.data.subreddits).toEqual([]);
    expect(r.data.googleShopping.shopping.totalCitations).toBe(0);
    expect(r.data.opportunities).toEqual({ citationTotal: 6, summary: [], items: [] });
  });
  it("passes the model filter and the range to the server", async () => {
    const { src, urls } = live();
    await src.sources({ ...q, range: 7, model: "claude" });
    expect(urls.sort()).toEqual(["http://agents.local:4111/visibility/citations?range=7&engine=claude", "http://agents.local:4111/visibility/gaps?range=7&engine=claude"]);
  });
  it("is empty with no answers in range, and an error when either call fails or has the wrong shape", async () => {
    expect(await live((u) => (u.includes("citations") ? res(200, { ...citations, answers: 0, total: 0 }) : res(200, gaps))).src.sources(q)).toEqual({ status: "empty", mode: "live", reason: "no_runs" });
    expect(await live((u) => (u.includes("gaps") ? res(500, {}) : res(200, citations))).src.sources(q)).toEqual({ status: "error", mode: "live", code: "unavailable" });
    expect(await live((u) => (u.includes("citations") ? res(429, {}) : res(200, gaps))).src.sources(q)).toEqual({ status: "error", mode: "live", code: "rate_limited" });
    expect(await live((u) => (u.includes("citations") ? res(200, { nope: 1 }) : res(200, gaps))).src.sources(q)).toEqual({ status: "error", mode: "live", code: "bad_data" });
  });
});

describe("live searches", () => {
  it("passes the fan-out counts through, and keeps unknown separate from zero", async () => {
    const { src, urls } = live();
    const r = await src.searches({ ...q, model: "chatgpt" });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r).toMatchObject({ mode: "live", isSample: false });
    expect(urls).toEqual(["http://agents.local:4111/visibility/searches?range=30&engine=chatgpt"]);
    expect(r.data.stats).toEqual({ totalRuns: 5, fanoutRuns: 3, avgQueriesPerFanoutRun: 1.3, byModel: [{ model: "ChatGPT", fanoutRuns: 2, unknown: 0 }, { model: "Claude", fanoutRuns: 0, unknown: 1 }] });
    expect(r.data.prompts[0]).toMatchObject({ id: "p1", avg: 1.5, queries: 3 });
    expect(r.data.wordChanges.dropped[0]).toEqual({ word: "what", count: 2, sharePct: 67, isStop: true });
    expect(r.data.terms).toEqual([{ term: "serum", count: 3 }]);
  });
  it("is empty with no runs and an error when the server fails", async () => {
    expect(await live(() => res(200, { ...searches, stats: { ...searches.stats, totalRuns: 0 } })).src.searches(q)).toEqual({ status: "empty", mode: "live", reason: "no_runs" });
    expect(await live(() => res(503, {})).src.searches(q)).toEqual({ status: "error", mode: "live", code: "unavailable" });
  });
});
