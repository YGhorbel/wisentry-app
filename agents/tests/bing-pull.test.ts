import { describe, expect, it } from "vitest";
import { loadBingConfig, type BingTransport } from "../src/seo/bing/auth";
import { pullBing } from "../src/seo/bing/pull";
import { memBingStore, BING_PULL_ID_RE } from "../src/seo/bing/store";

const KEY = "k3y-secret-value";
const config = { configured: true as const, apiKey: KEY };
const site = "https://wisentry.us/";
const now = new Date("2026-11-17T12:00:00Z");
const ms = (iso: string) => `/Date(${Date.parse(iso)})/`;

function fakeBing(opts: { status?: number; badBody?: boolean } = {}) {
  const seen: { url: string; method: string }[] = [];
  const t: BingTransport = async (r) => {
    seen.push(r);
    if (opts.status) return { status: opts.status, body: `{"Message":"echo ${KEY}"}` };
    if (opts.badBody) return { status: 200, body: "<html>" };
    const ok = (d: unknown) => ({ status: 200, body: JSON.stringify({ d }) });
    if (r.url.includes("/GetQueryStats?")) {
      return ok([
        { Query: "ai market research", Clicks: 2, Impressions: 20, AvgImpressionPosition: 4, AvgClickPosition: 3, Date: ms("2026-11-10T00:00:00Z") },
        { Query: "ai market research", Clicks: 1, Impressions: 20, AvgImpressionPosition: 8, AvgClickPosition: -1, Date: ms("2026-11-11T00:00:00Z") },
        { Query: "old query", Clicks: 9, Impressions: 90, AvgImpressionPosition: 1, AvgClickPosition: 1, Date: ms("2026-01-01T00:00:00Z") },
      ]);
    }
    if (r.url.includes("/GetPageStats?")) return ok([{ Query: "https://wisentry.us/", Clicks: 3, Impressions: 40, AvgImpressionPosition: -1, AvgClickPosition: -1, Date: ms("2026-11-10T00:00:00Z") }]);
    if (r.url.includes("/GetFeeds?")) return ok([{ Url: "https://wisentry.us/sitemap.xml", Type: "Sitemap", Status: "Success", LastCrawled: ms("2026-11-12T00:00:00Z"), UrlCount: 5 }]);
    return { status: 404, body: "{}" };
  };
  return { t, seen };
}

describe("loadBingConfig", () => {
  it("is not configured without the key and never echoes it", () => {
    expect(loadBingConfig({})).toEqual({ configured: false, reason: "BING_WEBMASTER_KEY is not set" });
    expect(loadBingConfig({ BING_WEBMASTER_KEY: "  " }).configured).toBe(false);
    expect(loadBingConfig({ BING_WEBMASTER_KEY: KEY })).toEqual({ configured: true, apiKey: KEY });
  });
});

describe("pullBing", () => {
  it("returns not_configured without a key and makes no call", async () => {
    const f = fakeBing();
    const r = await pullBing({ config: { configured: false, reason: "BING_WEBMASTER_KEY is not set" }, transport: f.t, store: memBingStore(), projectId: "p1", siteUrl: site, now });
    expect(r).toEqual({ status: "not_configured", reason: "BING_WEBMASTER_KEY is not set" });
    expect(f.seen).toHaveLength(0);
  });

  it("aggregates daily rows inside the window, skips older ones, and stores per project", async () => {
    const f = fakeBing();
    const store = memBingStore();
    const r = await pullBing({ config, transport: f.t, store, projectId: "p1", siteUrl: site, now, days: 28 });
    expect(r).toMatchObject({ status: "ok", queries: 1, pages: 1, sitemaps: 1 });
    expect(f.seen.every((s) => s.method === "GET")).toBe(true);
    const saved = await store.latest("p1");
    expect(saved?.id).toMatch(BING_PULL_ID_RE);
    expect(saved?.pull.queries).toEqual([{ key: "ai market research", clicks: 3, impressions: 40, ctr: 0.075, position: 6 }]);
    expect(saved?.pull.pages[0]).toMatchObject({ key: "https://wisentry.us/", clicks: 3, impressions: 40, position: 0 });
    expect(saved?.pull.sitemaps[0]).toMatchObject({ url: "https://wisentry.us/sitemap.xml", status: "Success", urlCount: 5 });
    expect(await store.latest("other")).toBeUndefined();
  });

  it("sends the key only in the request URL and never in a result or error", async () => {
    const f = fakeBing();
    const ok = await pullBing({ config, transport: f.t, store: memBingStore(), projectId: "p1", siteUrl: site, now });
    expect(f.seen[0].url).toContain(`apikey=${KEY}`);
    expect(f.seen[0].url).toContain("siteUrl=https%3A%2F%2Fwisentry.us%2F");
    expect(JSON.stringify(ok)).not.toContain(KEY);
    const bad = await pullBing({ config, transport: fakeBing({ status: 400 }).t, store: memBingStore(), projectId: "p1", siteUrl: site, now });
    expect(bad).toEqual({ status: "error", message: "Bing request failed (status 400)" });
    const html = await pullBing({ config, transport: fakeBing({ badBody: true }).t, store: memBingStore(), projectId: "p1", siteUrl: site, now });
    expect(html.status).toBe("error");
    expect(JSON.stringify(html)).not.toContain(KEY);
  });

  it("returns an error when the transport throws, without the key", async () => {
    const t: BingTransport = async (r) => { throw new Error(`boom ${r.url}`); };
    const r = await pullBing({ config, transport: t, store: memBingStore(), projectId: "p1", siteUrl: site, now });
    expect(r.status).toBe("error");
    expect(JSON.stringify(r)).not.toContain(KEY);
  });

  it("rejects an empty project id", async () => {
    await expect(memBingStore().save("", { siteUrl: site, startDate: "2026-10-21", endDate: "2026-11-17", pulledAt: now.toISOString(), queries: [], pages: [], sitemaps: [] })).rejects.toThrow("invalid project id");
  });
});
