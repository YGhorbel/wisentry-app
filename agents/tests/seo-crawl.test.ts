import { describe, expect, it } from "vitest";
import type { Transport } from "../src/brief/fetch";
import { crawlSite } from "../src/seo/crawl";

type Reply = { status: number; headers?: Record<string, string>; body?: string };
const HTML = { "content-type": "text/html" };
const long = (n: number, c = "a") => c.repeat(n);
const page = (title: string, desc: string, links: string[], extra = "") =>
  `<html><head>${title ? `<title>${title}</title>` : ""}${desc ? `<meta name="description" content="${desc}">` : ""}${extra}</head><body><h1>H</h1>${links.map((l) => `<a href="${l}">x</a>`).join("")}</body></html>`;
const T = long(40, "t");
const D = long(100, "d");

function fake(routes: Record<string, Reply>, blockedHosts: string[] = []) {
  const hits: string[] = [];
  const transport: Transport = async ({ url }) => {
    hits.push(url.pathname);
    const r = routes[url.host + url.pathname];
    if (!r) return { status: 404, headers: { "content-type": "text/html" }, body: "", truncated: false };
    return { status: r.status, headers: r.headers ?? HTML, body: r.body ?? "", truncated: false };
  };
  const sleeps: number[] = [];
  return {
    hits, sleeps,
    deps: { lookup: async (h: string) => (blockedHosts.includes(h) ? ["10.0.0.5"] : ["93.184.216.34"]), transport, userAgent: "WisentryBot/0.1" },
    run: (url: string, o: { pageCap?: number; throttleMs?: number } = {}) =>
      crawlSite({ startUrl: url, ...o }, { ...{ lookup: async (h: string) => (blockedHosts.includes(h) ? ["10.0.0.5"] : ["93.184.216.34"]), transport, userAgent: "WisentryBot/0.1" }, sleep: async (ms) => { sleeps.push(ms); }, now: () => new Date("2026-11-17T10:00:00Z") }),
  };
}
const text = { "content-type": "text/plain" };
const xml = { "content-type": "application/xml" };
const kinds = (r: Awaited<ReturnType<ReturnType<typeof fake>["run"]>>, k: string) => r.issues.filter((i) => i.kind === k);

describe("crawlSite", () => {
  it("crawls breadth first from the start page and follows same-origin links only", async () => {
    const f = fake({
      "example.com/": { status: 200, body: page(T, D, ["/a", "/b", "https://other.test/z"]) },
      "example.com/a": { status: 200, body: page(T + "a", D + "a", ["/c"]) },
      "example.com/b": { status: 200, body: page(T + "b", D + "b", []) },
      "example.com/c": { status: 200, body: page(T + "c", D + "c", []) },
    });
    const r = await f.run("https://example.com/", { throttleMs: 0 });
    expect(r.pages.map((p) => p.url)).toEqual(["https://example.com/", "https://example.com/a", "https://example.com/b", "https://example.com/c"]);
    expect(f.hits.some((h) => h === "/z")).toBe(false);
  });

  it("stops at the page cap and says so", async () => {
    const f = fake({ "example.com/": { status: 200, body: page(T, D, ["/a", "/b", "/c"]) } });
    const r = await f.run("https://example.com/", { pageCap: 2, throttleMs: 0 });
    expect(r.pages).toHaveLength(2);
    expect(r.capped).toBe(true);
  });

  it("waits between page fetches", async () => {
    const f = fake({ "example.com/": { status: 200, body: page(T, D, ["/a"]) }, "example.com/a": { status: 200, body: page(T + "a", D + "a", []) } });
    await f.run("https://example.com/", { throttleMs: 250 });
    expect(f.sleeps).toEqual([250]);
  });

  it("does not fetch pages robots.txt disallows, and counts them", async () => {
    const f = fake({
      "example.com/robots.txt": { status: 200, headers: text, body: "User-agent: *\nDisallow: /private" },
      "example.com/": { status: 200, body: page(T, D, ["/private/x", "/ok"]) },
      "example.com/ok": { status: 200, body: page(T + "o", D + "o", []) },
    });
    const r = await f.run("https://example.com/", { throttleMs: 0 });
    expect(f.hits).not.toContain("/private/x");
    expect(r.blockedByRobots).toBe(1);
    expect(r.robotsFound).toBe(true);
  });

  it("seeds the queue from the sitemap named in robots.txt and flags pages missing from it", async () => {
    const f = fake({
      "example.com/robots.txt": { status: 200, headers: text, body: "Sitemap: https://example.com/map.xml" },
      "example.com/map.xml": { status: 200, headers: xml, body: "<urlset><url><loc>https://example.com/only-in-map</loc></url><url><loc>https://elsewhere.test/q</loc></url></urlset>" },
      "example.com/": { status: 200, body: page(T, D, []) },
      "example.com/only-in-map": { status: 200, body: page(T + "m", D + "m", []) },
    });
    const r = await f.run("https://example.com/", { throttleMs: 0 });
    expect(r.sitemapUrls).toBe(1);
    expect(r.pages.map((p) => [p.url, p.inSitemap])).toEqual([["https://example.com/", false], ["https://example.com/only-in-map", true]]);
    expect(kinds(r, "sitemap_missing")).toHaveLength(0);
  });

  it("falls back to /sitemap.xml and reports a missing sitemap", async () => {
    const f = fake({ "example.com/": { status: 200, body: page(T, D, []) } });
    const r = await f.run("https://example.com/", { throttleMs: 0 });
    expect(f.hits).toContain("/sitemap.xml");
    expect(kinds(r, "sitemap_missing")).toHaveLength(1);
  });

  it("records the redirect chain and flags more than one hop", async () => {
    const f = fake({
      "example.com/": { status: 200, body: page(T, D, ["/old"]) },
      "example.com/old": { status: 301, headers: { location: "/mid" } },
      "example.com/mid": { status: 302, headers: { location: "/new" } },
      "example.com/new": { status: 200, body: page(T + "n", D + "n", []) },
    });
    const r = await f.run("https://example.com/", { throttleMs: 0 });
    const old = r.pages.find((p) => p.url === "https://example.com/old")!;
    expect(old.redirectChain).toEqual(["https://example.com/old", "https://example.com/mid"]);
    expect(old.finalUrl).toBe("https://example.com/new");
    expect(kinds(r, "redirect_chain")).toMatchObject([{ pageUrl: "https://example.com/old", detail: "2" }]);
  });

  it("flags a broken internal link on the page that holds it, and the failing page", async () => {
    const f = fake({ "example.com/": { status: 200, body: page(T, D, ["/gone"]) } });
    const r = await f.run("https://example.com/", { throttleMs: 0 });
    expect(r.pages.find((p) => p.url === "https://example.com/gone")).toMatchObject({ status: 404 });
    expect(kinds(r, "broken_link")).toEqual([{ kind: "broken_link", severity: "error", pageUrl: "https://example.com/", detail: "https://example.com/gone" }]);
  });

  it("flags missing, duplicate and badly sized titles and descriptions", async () => {
    const f = fake({
      "example.com/": { status: 200, body: page("", "", ["/a", "/b", "/c"]) },
      "example.com/a": { status: 200, body: page("Hi", "short", []) },
      "example.com/b": { status: 200, body: page(long(80), long(200), []) },
      "example.com/c": { status: 200, body: page("Hi", "short", []) },
    });
    const r = await f.run("https://example.com/", { throttleMs: 0 });
    expect(kinds(r, "title_missing").map((i) => i.pageUrl)).toEqual(["https://example.com/"]);
    expect(kinds(r, "description_missing")).toHaveLength(1);
    expect(kinds(r, "title_too_short").map((i) => i.pageUrl).sort()).toEqual(["https://example.com/a", "https://example.com/c"]);
    expect(kinds(r, "title_too_long")).toHaveLength(1);
    expect(kinds(r, "description_too_short")).toHaveLength(2);
    expect(kinds(r, "description_too_long")).toHaveLength(1);
    expect(kinds(r, "title_duplicate").map((i) => i.pageUrl).sort()).toEqual(["https://example.com/a", "https://example.com/c"]);
    expect(kinds(r, "description_duplicate")).toHaveLength(2);
  });

  it("flags noindex, missing canonical, a canonical pointing elsewhere, and h1 problems", async () => {
    const f = fake({
      "example.com/": { status: 200, body: page(T, D, ["/n", "/c"], '<meta name="robots" content="noindex">') },
      "example.com/n": { status: 200, body: `<html><head><title>${T}n</title><meta name="description" content="${D}n"><link rel="canonical" href="/n"></head><body><h1>a</h1><h1>b</h1></body></html>` },
      "example.com/c": { status: 200, body: `<html><head><title>${T}c</title><meta name="description" content="${D}c"><link rel="canonical" href="/n"></head><body></body></html>` },
    });
    const r = await f.run("https://example.com/", { throttleMs: 0 });
    expect(kinds(r, "noindex").map((i) => i.pageUrl)).toEqual(["https://example.com/"]);
    expect(kinds(r, "canonical_missing").map((i) => i.pageUrl)).toEqual(["https://example.com/"]);
    expect(kinds(r, "canonical_elsewhere").map((i) => i.pageUrl)).toEqual(["https://example.com/c"]);
    expect(kinds(r, "h1_multiple").map((i) => i.pageUrl)).toEqual(["https://example.com/n"]);
    expect(kinds(r, "h1_missing").map((i) => i.pageUrl)).toEqual(["https://example.com/c"]);
  });

  it("never reaches a private address and says nothing more than the failure class", async () => {
    const f = fake({ "internal.test/": { status: 200, body: page(T, D, []) } }, ["internal.test"]);
    const r = await f.run("https://internal.test/", { throttleMs: 0 });
    expect(f.hits).toEqual([]);
    expect(r.pages[0]).toMatchObject({ status: 0, failure: "blocked_address" });
  });

  it("rejects a start address that is not http(s)", async () => {
    const f = fake({});
    await expect(f.run("ftp://example.com/")).rejects.toThrow();
  });

  it("counts issues by severity", async () => {
    const f = fake({ "example.com/": { status: 200, body: page("", "", ["/gone"]) } });
    const r = await f.run("https://example.com/", { throttleMs: 0 });
    expect(r.counts.error).toBeGreaterThan(0);
    expect(r.counts.error + r.counts.warning + r.counts.info).toBe(r.issues.length);
  });
});

describe("crawlSite robots.txt cache", () => {
  it("fetches robots.txt once per run, however many pages are crawled", async () => {
    const f = fake({
      "example.com/robots.txt": { status: 200, headers: text, body: "User-agent: *\nDisallow: /private" },
      "example.com/": { status: 200, body: page(T, D, ["/a", "/b", "/private/x"]) },
      "example.com/a": { status: 200, body: page(T + "a", D + "a", []) },
      "example.com/b": { status: 200, body: page(T + "b", D + "b", []) },
    });
    const r = await f.run("https://example.com/", { throttleMs: 0 });
    expect(r.pages.length).toBeGreaterThanOrEqual(3);
    expect(f.hits.filter((h) => h === "/robots.txt")).toHaveLength(1);
    expect(r.blockedByRobots).toBe(1);
  });

  it("fetches a missing robots.txt once per run and still crawls", async () => {
    const f = fake({
      "example.com/": { status: 200, body: page(T, D, ["/a", "/b"]) },
      "example.com/a": { status: 200, body: page(T + "a", D + "a", []) },
      "example.com/b": { status: 200, body: page(T + "b", D + "b", []) },
    });
    const r = await f.run("https://example.com/", { throttleMs: 0 });
    expect(r.pages).toHaveLength(3);
    expect(r.robotsFound).toBe(false);
    expect(f.hits.filter((h) => h === "/robots.txt")).toHaveLength(1);
  });

  it("an unreadable robots.txt means do not fetch: nothing crawled, fetched once", async () => {
    const hits: string[] = [];
    const transport: Transport = async ({ url }) => {
      hits.push(url.pathname);
      if (url.pathname === "/robots.txt") throw new Error("boom");
      return { status: 200, headers: HTML, body: url.pathname === "/" ? page(T, D, ["/a"]) : page(T + "a", D + "a", []), truncated: false };
    };
    const r = await crawlSite({ startUrl: "https://example.com/", throttleMs: 0 }, { lookup: async () => ["93.184.216.34"], transport, userAgent: "WisentryBot/0.1", sleep: async () => {} });
    expect(r.pages).toEqual([]);
    expect(r.robotsFound).toBe(false);
    expect(hits).toEqual(["/robots.txt"]);
  });

  it("a robots.txt that answers 503: every page tried is blockedByRobots and none is fetched", async () => {
    const f = fake({
      "example.com/robots.txt": { status: 503, headers: text },
      "example.com/": { status: 200, body: page(T, D, ["/a"]) },
      "example.com/a": { status: 200, body: page(T + "a", D + "a", []) },
    });
    const r = await f.run("https://example.com/", { throttleMs: 0 });
    expect(r.pages).toEqual([]);
    expect(r.blockedByRobots).toBeGreaterThanOrEqual(1);
    expect(f.hits).toEqual(["/robots.txt"]);
  });

  it("audits X-Robots-Tag, hreflang and image alt text from real fetched pages", async () => {
    const en = `<html><head><title>${T}</title><meta name="description" content="${D}"><link rel="alternate" hreflang="fr" href="/fr"><link rel="alternate" hreflang="en_GB" href="/gb"></head><body><h1>H</h1><img src="a.png"><img src="b.png" alt="ok"><a href="/fr">f</a></body></html>`;
    const fr = page(T + "f", D + "f", [], '<link rel="alternate" hreflang="de" href="/de">');
    const f = fake({
      "example.com/": { status: 200, headers: { ...HTML, "x-robots-tag": "noindex, nofollow" }, body: en },
      "example.com/fr": { status: 200, body: fr },
    });
    const r = await f.run("https://example.com/", { throttleMs: 0 });
    expect(kinds(r, "x_robots_noindex")).toMatchObject([{ pageUrl: "https://example.com/" }]);
    expect(kinds(r, "x_robots_nofollow")).toHaveLength(1);
    expect(kinds(r, "image_alt_missing")).toMatchObject([{ pageUrl: "https://example.com/", detail: "1" }]);
    expect(kinds(r, "hreflang_invalid")).toMatchObject([{ detail: "en_GB" }]);
    expect(kinds(r, "hreflang_no_return")).toMatchObject([{ pageUrl: "https://example.com/", detail: "https://example.com/fr" }]);
  });

  it("raises none of the new issues on a clean page", async () => {
    const f = fake({ "example.com/": { status: 200, body: page(T, D, [], '<link rel="alternate" hreflang="x-default" href="/">') } });
    const r = await f.run("https://example.com/", { throttleMs: 0 });
    for (const k of ["x_robots_noindex", "x_robots_nofollow", "hreflang_invalid", "hreflang_no_return", "image_alt_missing"]) expect(kinds(r, k)).toEqual([]);
  });
});
