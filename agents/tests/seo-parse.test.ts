import { describe, expect, it } from "vitest";
import { parsePage, parseXRobots } from "../src/seo/parse-page";
import { parseSitemap, robotsSitemaps } from "../src/seo/sitemap";

const page = `<html><head><title>  Home &amp; Co </title>
<meta name="description" content="A short description.">
<link rel="canonical" href="/home">
<meta name="robots" content="NoIndex, follow"></head>
<body><h1>One</h1><h1>Two</h1>
<a href="/about#team">About</a><a href="https://example.com/x?y=1">x</a><a href="https://other.test/z">off</a>
<a href="mailto:a@b.c">mail</a><a href="javascript:void(0)">js</a><a href="/logo.png">img</a><a href="/about">dup</a></body></html>`;

describe("parsePage", () => {
  const p = parsePage(page, new URL("https://example.com/start"));
  it("reads title, description, canonical, h1 count and noindex", () => {
    expect(p.title).toBe("Home & Co");
    expect(p.description).toBe("A short description.");
    expect(p.canonical).toBe("https://example.com/home");
    expect(p.h1Count).toBe(2);
    expect(p.noindex).toBe(true);
  });
  it("keeps same-origin page links only, without fragments, assets or duplicates", () => {
    expect(p.links).toEqual(["https://example.com/about", "https://example.com/x?y=1"]);
  });
  it("reports nothing for a bare page", () => {
    expect(parsePage("<html></html>", new URL("https://example.com/"))).toEqual({ title: "", description: "", canonical: undefined, h1Count: 0, noindex: false, links: [], hreflang: [], imagesWithoutAlt: 0 });
  });
});

describe("sitemaps", () => {
  it("reads Sitemap lines from robots.txt", () => {
    expect(robotsSitemaps("User-agent: *\nSitemap: https://example.com/s.xml\n# Sitemap: https://x/y\nsitemap: https://example.com/t.xml")).toEqual(["https://example.com/s.xml", "https://example.com/t.xml"]);
  });
  it("reads a urlset", () => {
    const r = parseSitemap("<urlset><url><loc>https://example.com/a</loc></url><url><loc> https://example.com/b </loc></url></urlset>");
    expect(r).toEqual({ kind: "urlset", locs: ["https://example.com/a", "https://example.com/b"] });
  });
  it("reads a sitemap index", () => {
    expect(parseSitemap("<sitemapindex><sitemap><loc>https://example.com/s1.xml</loc></sitemap></sitemapindex>")).toEqual({ kind: "index", locs: ["https://example.com/s1.xml"] });
  });
  it("returns an empty urlset for text that is not a sitemap", () => {
    expect(parseSitemap("<html>nope</html>")).toEqual({ kind: "urlset", locs: [] });
  });
});

describe("parsePage: hreflang and images", () => {
  const base = new URL("https://example.com/en/");
  it("reads alternate links, resolved against the page, with the language code as written", () => {
    const p = parsePage('<head><link rel="alternate" hreflang="fr" href="/fr/"><link rel="ALTERNATE" hreflang="x-default" href="https://example.com/"><link rel="alternate" type="application/rss+xml" href="/feed"></head>', base);
    expect(p.hreflang).toEqual([{ lang: "fr", href: "https://example.com/fr/" }, { lang: "x-default", href: "https://example.com/" }]);
  });
  it("counts images with no alt attribute; an empty alt marks a decorative image and is fine", () => {
    const p = parsePage('<img src="a.png"><img src="b.png" alt=""><img src="c.png" alt="A chart"><img src="d.png">', base);
    expect(p.imagesWithoutAlt).toBe(2);
  });
});

describe("parseXRobots", () => {
  it("reads noindex and nofollow", () => {
    expect(parseXRobots("noindex, nofollow")).toEqual({ noindex: true, nofollow: true });
    expect(parseXRobots("NOINDEX")).toEqual({ noindex: true, nofollow: false });
  });
  it("treats none as both, and ignores an unrelated directive", () => {
    expect(parseXRobots("none")).toEqual({ noindex: true, nofollow: true });
    expect(parseXRobots("max-snippet:50, noarchive")).toEqual({ noindex: false, nofollow: false });
  });
  it("honours a googlebot prefix and ignores one meant for another crawler", () => {
    expect(parseXRobots("googlebot: noindex")).toEqual({ noindex: true, nofollow: false });
    expect(parseXRobots("otherbot: noindex, nofollow")).toEqual({ noindex: false, nofollow: false });
  });
  it("reads nothing from a missing header", () => {
    expect(parseXRobots(undefined)).toEqual({ noindex: false, nofollow: false });
  });
});
