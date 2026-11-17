import { describe, expect, it } from "vitest";
import { memCrawlStore, CRAWL_RUN_ID_RE } from "../src/seo/store";
import type { SiteCrawl } from "../src/seo/types";

const crawl = (origin: string, errors = 1): SiteCrawl => ({
  startUrl: `${origin}/`, origin, startedAt: "2026-11-17T10:00:00.000Z", finishedAt: "2026-11-17T10:00:05.000Z", pageCap: 50, capped: false,
  robotsFound: true, sitemapUrls: 2, blockedByRobots: 0,
  pages: [{ url: `${origin}/`, status: 200, redirectChain: [], title: "T", description: "D", h1Count: 1, noindex: false, inSitemap: true, linkCount: 0 }],
  issues: Array.from({ length: errors }, () => ({ kind: "broken_link" as const, severity: "error" as const, pageUrl: `${origin}/`, detail: `${origin}/x` })),
  counts: { error: errors, warning: 0, info: 0 },
});

describe("crawl store", () => {
  it("saves a crawl and reads it back as the project's latest", async () => {
    const s = memCrawlStore();
    const id = await s.save("p1", crawl("https://a.test"));
    expect(id).toMatch(CRAWL_RUN_ID_RE);
    const latest = await s.latest("p1");
    expect(latest).toMatchObject({ id, projectId: "p1", crawl: { origin: "https://a.test" } });
    expect(latest?.crawl.issues).toHaveLength(1);
  });
  it("returns the newest run, and lists runs newest first with counts only", async () => {
    const s = memCrawlStore();
    await s.save("p1", crawl("https://a.test", 1));
    const second = await s.save("p1", { ...crawl("https://a.test", 3), finishedAt: "2026-11-18T10:00:00.000Z" });
    expect((await s.latest("p1"))?.id).toBe(second);
    const runs = await s.list("p1");
    expect(runs.map((r) => r.counts.error)).toEqual([3, 1]);
    expect(runs[0]).not.toHaveProperty("crawl");
  });
  it("never shows one project's crawl to another", async () => {
    const s = memCrawlStore();
    await s.save("p1", crawl("https://a.test"));
    expect(await s.latest("p2")).toBeUndefined();
    expect(await s.list("p2")).toEqual([]);
  });
  it("rejects a project id that is empty", async () => {
    await expect(memCrawlStore().save("", crawl("https://a.test"))).rejects.toThrow();
  });
});
