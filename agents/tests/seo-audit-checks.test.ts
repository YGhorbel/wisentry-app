import { describe, expect, it } from "vitest";
import { auditCrawl } from "../src/seo/audit";
import type { CrawledPage } from "../src/seo/types";

const O = "https://example.com";
let n = 0;
const pg = (path: string, extra: Partial<CrawledPage> = {}): CrawledPage => ({
  url: `${O}${path}`, status: 200, redirectChain: [], title: `Title number ${++n} that is long enough`, description: `Description ${n} `.padEnd(90, "x"),
  canonical: `${O}${path}`, h1Count: 1, noindex: false, inSitemap: true, linkCount: 0, ...extra,
});
const run = (pages: CrawledPage[]) => auditCrawl({ origin: O, pages, links: new Map(), sitemapFound: true });
const of = (issues: ReturnType<typeof run>, kind: string) => issues.filter((i) => i.kind === kind);

describe("x-robots-tag checks", () => {
  it("flags a header noindex and nofollow on the page they sit on", () => {
    const i = run([pg("/a", { xRobotsNoindex: true, xRobotsNofollow: true })]);
    expect(of(i, "x_robots_noindex")).toEqual([{ kind: "x_robots_noindex", severity: "warning", pageUrl: `${O}/a` }]);
    expect(of(i, "x_robots_nofollow")).toEqual([{ kind: "x_robots_nofollow", severity: "info", pageUrl: `${O}/a` }]);
  });
  it("flags nothing on a page with no header directives", () => {
    const i = run([pg("/a"), pg("/b", { xRobotsNoindex: false, xRobotsNofollow: false })]);
    expect(of(i, "x_robots_noindex")).toEqual([]);
    expect(of(i, "x_robots_nofollow")).toEqual([]);
  });
});

describe("hreflang checks", () => {
  const en = (alts: { lang: string; href: string }[]) => pg("/en", { hreflang: alts });
  it("accepts well-formed codes, x-default and a region or script subtag", () => {
    const alts = ["en", "fr-CA", "zh-Hant", "es-419", "x-default"].map((lang) => ({ lang, href: `${O}/en` }));
    expect(of(run([en(alts)]), "hreflang_invalid")).toEqual([]);
  });
  it("flags an invalid code once per bad entry, naming the code", () => {
    const i = of(run([en([{ lang: "english", href: `${O}/x` }, { lang: "", href: `${O}/y` }, { lang: "en_US", href: `${O}/z` }])]), "hreflang_invalid");
    expect(i.map((x) => x.detail)).toEqual(["english", "(empty)", "en_US"]);
    expect(i[0]).toMatchObject({ severity: "warning", pageUrl: `${O}/en` });
  });
  it("flags a missing return link when the alternate was crawled and does not point back", () => {
    const i = run([en([{ lang: "fr", href: `${O}/fr` }]), pg("/fr", { hreflang: [] })]);
    expect(of(i, "hreflang_no_return")).toEqual([{ kind: "hreflang_no_return", severity: "warning", pageUrl: `${O}/en`, detail: `${O}/fr` }]);
  });
  it("does not flag when the alternate links back, or was not crawled, or is the page itself", () => {
    const back = run([en([{ lang: "fr", href: `${O}/fr` }]), pg("/fr", { hreflang: [{ lang: "en", href: `${O}/en` }] })]);
    expect(of(back, "hreflang_no_return")).toEqual([]);
    expect(of(run([en([{ lang: "fr", href: `${O}/fr` }])]), "hreflang_no_return")).toEqual([]);
    expect(of(run([en([{ lang: "en", href: `${O}/en` }])]), "hreflang_no_return")).toEqual([]);
  });
  it("does not judge a return link against an alternate that failed to load", () => {
    const i = run([en([{ lang: "fr", href: `${O}/fr` }]), pg("/fr", { status: 404 })]);
    expect(of(i, "hreflang_no_return")).toEqual([]);
  });
  it("matches the return link through a redirect, on the address the alternate finally served", () => {
    const fr = pg("/fr-old", { finalUrl: `${O}/fr`, redirectChain: [`${O}/fr-old`], hreflang: [{ lang: "en", href: `${O}/en` }] });
    expect(of(run([en([{ lang: "fr", href: `${O}/fr` }]), fr]), "hreflang_no_return")).toEqual([]);
  });
});

describe("image alt checks", () => {
  it("flags a page with images missing alt text and gives the count", () => {
    expect(of(run([pg("/a", { imagesWithoutAlt: 3 })]), "image_alt_missing")).toEqual([{ kind: "image_alt_missing", severity: "warning", pageUrl: `${O}/a`, detail: "3" }]);
  });
  it("flags nothing when every image has alt, or there are none", () => {
    expect(of(run([pg("/a", { imagesWithoutAlt: 0 }), pg("/b")]), "image_alt_missing")).toEqual([]);
  });
  it("does not run page checks on a page that did not load", () => {
    const i = run([pg("/a", { status: 500, imagesWithoutAlt: 2, xRobotsNoindex: true })]);
    expect(of(i, "image_alt_missing")).toEqual([]);
    expect(of(i, "x_robots_noindex")).toEqual([]);
  });
});
