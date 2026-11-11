/** Sample organic-search figures for the demo dashboard. Not live Search Console data. */

export const SEO_SUMMARY = {
  clicks: 18420,
  clicksChange: 0.12,
  impressions: 412000,
  impressionsChange: 0.08,
  ctr: 0.0447,
  ctrChange: 0.003,
  avgPosition: 12.4,
  avgPositionChange: -1.1,
  referringDomains: 286,
  referringDomainsChange: 18,
  backlinks: 1420,
  backlinksGained: 64,
  backlinksLost: 21,
};

export const SEO_TRAFFIC_SERIES = [
  { date: "Oct 13", clicks: 480, impressions: 11200 },
  { date: "Oct 20", clicks: 510, impressions: 11840 },
  { date: "Oct 27", clicks: 545, impressions: 12410 },
  { date: "Nov 3", clicks: 590, impressions: 13120 },
  { date: "Nov 9", clicks: 620, impressions: 13980 },
];

export const SEO_KEYWORDS = [
  { keyword: "vitamin c serum sensitive skin", position: 4.2, change: -1.4, volume: 2400, intent: "Commercial", url: "/serum" },
  { keyword: "lumen vs halo", position: 6.1, change: 0.8, volume: 880, intent: "Commercial", url: "/compare/halo" },
  { keyword: "cruelty free vitamin c", position: 9.4, change: -2.1, volume: 1600, intent: "Informational", url: "/ingredients" },
  { keyword: "best serum for dark spots", position: 14.2, change: 1.2, volume: 5400, intent: "Commercial", url: "/guides/dark-spots" },
  { keyword: "gentle retinol beginners", position: 18.6, change: -0.4, volume: 3200, intent: "Informational", url: "/guides/retinol" },
  { keyword: "lumen skincare", position: 3.1, change: -0.2, volume: 1900, intent: "Navigational", url: "/" },
];

export const SEO_PAGES = [
  { path: "/serum", clicks: 4210, impressions: 62000, ctr: 0.068, position: 5.2, change: 0.14 },
  { path: "/compare/halo", clicks: 2180, impressions: 41000, ctr: 0.053, position: 7.8, change: -0.06 },
  { path: "/guides/dark-spots", clicks: 1640, impressions: 88000, ctr: 0.019, position: 16.4, change: 0.22 },
  { path: "/ingredients", clicks: 980, impressions: 24000, ctr: 0.041, position: 11.1, change: 0.05 },
  { path: "/blog/routine", clicks: 640, impressions: 51000, ctr: 0.013, position: 22.0, change: -0.11 },
];

export const SEO_TECHNICAL = [
  { id: "t1", severity: "high" as const, title: "12 soft-404 URLs in sitemap", detail: "Sitemap includes retired SKUs returning soft 404.", action: "Remove or 301 to replacements." },
  { id: "t2", severity: "medium" as const, title: "LCP > 2.5s on /guides/*", detail: "Median LCP 3.1s on mobile for long guides.", action: "Defer hero images; preload critical font." },
  { id: "t3", severity: "medium" as const, title: "Missing Product structured data on 4 PDPs", detail: "Product schema absent on variant pages.", action: "Add Product + Offer JSON-LD." },
  { id: "t4", severity: "low" as const, title: "3 redirect chains (2 hops)", detail: "Legacy blog URLs hop via /old before destination.", action: "Collapse to single 301." },
  { id: "t5", severity: "low" as const, title: "robots.txt allows staging paths", detail: "/preview/ is crawlable.", action: "Disallow /preview/ in production robots.txt." },
];

export const SEO_BACKLINKS = [
  { domain: "byrdie.com", links: 6, firstSeen: "2026-08-12", type: "Editorial" },
  { domain: "reddit.com", links: 14, firstSeen: "2026-03-02", type: "UGC" },
  { domain: "healthline.com", links: 2, firstSeen: "2026-10-01", type: "Editorial" },
  { domain: "allure.com", links: 3, firstSeen: "2026-09-18", type: "Editorial" },
  { domain: "dermreview.example", links: 1, firstSeen: "2026-11-04", type: "Review" },
];

export const SEO_DEVICES = [
  { device: "Mobile", clicks: 11200, share: 0.61 },
  { device: "Desktop", clicks: 6100, share: 0.33 },
  { device: "Tablet", clicks: 1120, share: 0.06 },
];

export const SEO_COUNTRIES = [
  { country: "United States", clicks: 9800 },
  { country: "United Kingdom", clicks: 2400 },
  { country: "Canada", clicks: 1600 },
  { country: "Australia", clicks: 980 },
  { country: "Germany", clicks: 720 },
];

/** Cross-channel sample opportunities (SEO × GEO). */
export const CROSS_CHANNEL = [
  {
    title: "High organic impressions, low AI citations",
    detail: "/guides/dark-spots ranks for volume queries but rarely appears in AI citation sets.",
    seoSignal: "88k impressions · 1.9% CTR",
    geoSignal: "12 citations · 2% of domain share",
  },
  {
    title: "Strong GEO citations, thin organic traffic",
    detail: "lumen.example ingredient pages are cited by engines but under-index for head terms.",
    seoSignal: "Position 28 for ‘vitamin c ingredients’",
    geoSignal: "Top first-party citation domain",
  },
  {
    title: "Competitor wins both channels on comparison intent",
    detail: "Halo owns ‘lumen vs halo’ in SERPs and in AI answer framing.",
    seoSignal: "Halo #2 · Lumen #6",
    geoSignal: "Halo mentioned first in 61% of comparison answers",
  },
];
