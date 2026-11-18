import { describe, expect, it } from "vitest";
import { joinChannels, normaliseUrl } from "../src/seo/join";
import type { SiteCrawl } from "../src/seo/types";

const row = (key: string, clicks: number, impressions: number, position = 5) => ({ key, clicks, impressions, ctr: impressions ? clicks / impressions : 0, position });
const crawl = (): SiteCrawl => ({
  startUrl: "https://example.com/", origin: "https://example.com", startedAt: "t", finishedAt: "t", pageCap: 50, capped: false,
  robotsFound: true, sitemapUrls: 0, blockedByRobots: 0,
  pages: [
    { url: "https://example.com/", status: 200, redirectChain: [], title: "a", description: "", h1Count: 1, noindex: false, inSitemap: true, linkCount: 3 },
    { url: "https://example.com/pricing", status: 404, redirectChain: [], title: "", description: "", h1Count: 0, noindex: false, inSitemap: false, linkCount: 0 },
  ],
  issues: [
    { kind: "http_error", severity: "error", pageUrl: "https://example.com/pricing", detail: "404" },
    { kind: "title_missing", severity: "warning", pageUrl: "https://example.com/pricing" },
  ],
  counts: { error: 1, warning: 1, info: 0 },
});
const gsc = (pages: ReturnType<typeof row>[]) => ({ siteUrl: "sc-domain:example.com", startDate: "2026-11-01", endDate: "2026-11-14", pulledAt: "t", queries: [], pages, sitemaps: [], inspections: [] });
const bing = (pages: ReturnType<typeof row>[]) => ({ siteUrl: "https://example.com/", startDate: "2026-11-01", endDate: "2026-11-14", pulledAt: "t", queries: [], pages, sitemaps: [] });

describe("normaliseUrl", () => {
  it("folds case, fragment, www, scheme, trailing slash, default port and tracking params", () => {
    const want = "example.com/a?b=1";
    for (const u of ["https://Example.com/a/?b=1#x", "http://www.example.com:80/a?b=1&utm_source=x", "https://example.com:443/a?gclid=z&b=1"]) expect(normaliseUrl(u)).toBe(want);
  });
  it("sorts query params and keeps the root as a bare host", () => {
    expect(normaliseUrl("https://example.com/?b=2&a=1")).toBe("example.com/?a=1&b=2");
    expect(normaliseUrl("https://example.com")).toBe("example.com/");
  });
  it("keeps path case and returns undefined for non-http or junk input", () => {
    expect(normaliseUrl("https://example.com/About")).toBe("example.com/About");
    expect(normaliseUrl("mailto:a@b.c")).toBeUndefined();
    expect(normaliseUrl("not a url")).toBeUndefined();
  });
});

describe("joinChannels", () => {
  it("joins crawl issues with GSC and Bing numbers per url, despite url spelling", () => {
    const out = joinChannels({
      crawl: crawl(),
      gsc: gsc([row("https://example.com/pricing/", 10, 100, 4), row("https://example.com/", 50, 500, 2)]),
      bing: bing([row("http://www.example.com/pricing", 2, 20, 8)]),
    });
    const p = out.rows.find((r) => r.url === "example.com/pricing")!;
    expect(p.crawl?.status).toBe(404);
    expect(p.crawl?.issues.map((i) => i.kind)).toEqual(["http_error", "title_missing"]);
    expect(p.gsc).toMatchObject({ clicks: 10, impressions: 100, position: 4 });
    expect(p.bing).toMatchObject({ clicks: 2, impressions: 20 });
    expect(p.clicks).toBe(12);
    expect(p.impressions).toBe(120);
    expect(out.available).toEqual({ crawl: true, gsc: true, bing: true });
  });
  it("sorts by impressions then url, and merges rows that normalise to one url with impression-weighted position", () => {
    const out = joinChannels({ gsc: gsc([row("https://example.com/a", 1, 10, 2), row("https://example.com/a/", 1, 30, 6), row("https://example.com/b", 0, 100, 1)]) });
    expect(out.rows.map((r) => r.url)).toEqual(["example.com/b", "example.com/a"]);
    expect(out.rows[1].gsc).toMatchObject({ clicks: 2, impressions: 40, position: 5 });
    expect(out.rows[1].crawl).toBeUndefined();
    expect(out.available).toEqual({ crawl: false, gsc: true, bing: false });
  });
  it("is empty when no channel is given and skips unparseable urls", () => {
    expect(joinChannels({}).rows).toEqual([]);
    expect(joinChannels({ bing: bing([row("junk", 1, 1)]) }).rows).toEqual([]);
  });
  it("flags crawl errors on urls that get search traffic, and counts totals", () => {
    const out = joinChannels({ crawl: crawl(), gsc: gsc([row("https://example.com/pricing", 3, 30)]) });
    expect(out.totals).toMatchObject({ urls: 2, withIssues: 1, errorsWithTraffic: 1, clicks: 3, impressions: 30 });
    const home = out.rows.find((r) => r.url === "example.com/")!;
    expect(home.crawl?.issues).toEqual([]);
    expect(home.gsc).toBeUndefined();
  });
});
