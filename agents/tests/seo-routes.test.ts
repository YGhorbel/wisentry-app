import { beforeEach, describe, expect, it } from "vitest";
import { createSeoRoutes } from "../src/seo/routes";
import { memCrawlStore, type CrawlStore } from "../src/seo/store";
import { memGscStore, type GscPull, type GscStore } from "../src/seo/gsc/store";
import type { SiteCrawl } from "../src/seo/types";

const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };

function ctx(url: string, headers: Record<string, string>) {
  const h = new Headers(headers);
  return { req: { header: (n: string) => h.get(n) ?? undefined, url, raw: new Request(url, { headers: h }) }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
}
const pull = (days: number, pulledAt: string): GscPull => ({
  siteUrl: "sc-domain:lumen.example", startDate: "2026-10-01", endDate: new Date(Date.parse("2026-10-01T00:00:00Z") + (days - 1) * 86_400_000).toISOString().slice(0, 10), pulledAt,
  queries: [{ key: "vitamin c serum", clicks: 30, impressions: 300, ctr: 0.1, position: 4 }, { key: "lumen", clicks: 10, impressions: 100, ctr: 0.1, position: 2 }],
  pages: [{ key: "https://lumen.example/serum", clicks: 30, impressions: 300, ctr: 0.1, position: 5 }, { key: "https://lumen.example/", clicks: 10, impressions: 100, ctr: 0.1, position: 1 }],
  sitemaps: [{ path: "https://lumen.example/sitemap.xml", isPending: false, warnings: 1, errors: 0, submitted: 10, indexed: 8 }], inspections: [],
});
const crawl: SiteCrawl = {
  startUrl: "https://lumen.example/", origin: "https://lumen.example", startedAt: "2026-11-17T10:00:00Z", finishedAt: "2026-11-17T10:01:00Z", pageCap: 50, capped: false, robotsFound: true, sitemapUrls: 3, blockedByRobots: 0,
  pages: [],
  issues: [
    { kind: "title_missing", severity: "error", pageUrl: "https://lumen.example/a" },
    { kind: "title_missing", severity: "error", pageUrl: "https://lumen.example/b" },
    { kind: "h1_multiple", severity: "warning", pageUrl: "https://lumen.example/c" },
  ],
  counts: { error: 2, warning: 1, info: 0 },
};

let gsc: GscStore;
let cr: CrawlStore;
let routes: Route[];
const get = async (qs: string, headers: Record<string, string> = good) => {
  const route = routes.find((r) => r.method === "GET" && r.path === "/seo/view")!;
  const res = await route.handler(ctx(`http://agents/seo/view${qs}`, headers));
  return { status: res.status, body: (await res.json()) as any };
};
beforeEach(() => {
  gsc = memGscStore();
  cr = memCrawlStore();
  routes = createSeoRoutes({ gsc, crawl: cr, internalToken: token }) as unknown as Route[];
});

describe("GET /seo/view", () => {
  it("refuses callers without the token or identity", async () => {
    expect((await get("?range=28", {})).status).toBe(403);
    expect((await get("?range=28", { ...good, authorization: "Bearer nope" })).status).toBe(403);
  });
  it("rejects a range that is not offered", async () => {
    expect((await get("?range=5")).status).toBe(400);
    expect((await get("")).status).toBe(400);
  });
  it("is 404 when the project has neither a pull nor a crawl", async () => {
    expect((await get("?range=28")).status).toBe(404);
  });
  it("returns totals and top rows from the pull whose window matches the range", async () => {
    await gsc.save("dev-project", pull(28, "2026-11-10T00:00:00Z"));
    await gsc.save("dev-project", pull(7, "2026-11-12T00:00:00Z"));
    const r = await get("?range=28");
    expect(r.status).toBe(200);
    expect(r.body.gsc.windowDays).toBe(28);
    expect(r.body.gsc.totals).toEqual({ clicks: 40, impressions: 400, ctr: 0.1, position: 4 });
    expect(r.body.gsc.queries[0]).toMatchObject({ key: "vitamin c serum", clicks: 30 });
    expect(r.body.gsc.pages[0].key).toBe("https://lumen.example/serum");
    expect(r.body.gsc.sitemaps).toEqual({ count: 1, submitted: 10, indexed: 8, errors: 0, warnings: 1 });
    expect(r.body.crawl).toBeNull();
  });
  it("falls back to the newest pull and says which window it covers", async () => {
    await gsc.save("dev-project", pull(28, "2026-11-10T00:00:00Z"));
    const r = await get("?range=7");
    expect(r.body.gsc.windowDays).toBe(28);
  });
  it("groups crawl issues by kind with a count and a few example pages", async () => {
    await cr.save("dev-project", crawl);
    const r = await get("?range=28");
    expect(r.body.gsc).toBeNull();
    expect(r.body.crawl.counts).toEqual({ error: 2, warning: 1, info: 0 });
    expect(r.body.crawl.issues[0]).toEqual({ kind: "title_missing", severity: "error", count: 2, pageUrls: ["https://lumen.example/a", "https://lumen.example/b"] });
    expect(r.body.crawl.issues).toHaveLength(2);
  });
  it("never shows another project's data", async () => {
    await gsc.save("other", pull(28, "2026-11-10T00:00:00Z"));
    await cr.save("other", crawl);
    expect((await get("?range=28")).status).toBe(404);
  });
  it("answers 503 when a store fails", async () => {
    const bad: GscStore = { save: async () => "x", latest: async () => { throw new Error("db"); } };
    const rs = createSeoRoutes({ gsc: bad, crawl: cr, internalToken: token }) as unknown as Route[];
    const res = await rs[0].handler(ctx("http://agents/seo/view?range=28", good));
    expect(res.status).toBe(503);
  });
});
