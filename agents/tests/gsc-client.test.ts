import { describe, expect, it } from "vitest";
import { inspectUrl, listSitemaps, searchAnalytics } from "../src/seo/gsc/client";
import type { GscTransport } from "../src/seo/gsc/auth";

type Req = Parameters<GscTransport>[0];
const site = "sc-domain:wisentry.us";
const fake = (responses: unknown[], seen: Req[] = []): GscTransport => async (r) => {
  seen.push(r);
  return { status: 200, body: JSON.stringify(responses.shift()) };
};
const row = (k: string, n = 1) => ({ keys: [k], clicks: n, impressions: n * 10, ctr: 0.1, position: 3.2 });
const base = { siteUrl: site, startDate: "2026-10-20", endDate: "2026-11-16" };

describe("searchAnalytics", () => {
  it("posts the query, encodes the site and returns typed rows", async () => {
    const seen: Req[] = [];
    const rows = await searchAnalytics(fake([{ rows: [row("a"), row("b")] }], seen), "TOKEN", { ...base, dimension: "query", rowLimit: 10 });
    expect(rows).toEqual([
      { key: "a", clicks: 1, impressions: 10, ctr: 0.1, position: 3.2 },
      { key: "b", clicks: 1, impressions: 10, ctr: 0.1, position: 3.2 },
    ]);
    expect(seen[0].url).toBe("https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Awisentry.us/searchAnalytics/query");
    expect(seen[0].headers.authorization).toBe("Bearer TOKEN");
    expect(JSON.parse(seen[0].body ?? "")).toEqual({ startDate: "2026-10-20", endDate: "2026-11-16", dimensions: ["query"], rowLimit: 10, startRow: 0 });
  });
  it("pages with startRow until a short page, and stops at maxRows", async () => {
    const seen: Req[] = [];
    const rows = await searchAnalytics(fake([{ rows: [row("a"), row("b")] }, { rows: [row("c")] }], seen), "T", { ...base, dimension: "page", rowLimit: 2 });
    expect(rows.map((r) => r.key)).toEqual(["a", "b", "c"]);
    expect(JSON.parse(seen[1].body ?? "").startRow).toBe(2);
    const capped = await searchAnalytics(fake([{ rows: [row("a"), row("b")] }, { rows: [row("c"), row("d")] }]), "T", { ...base, dimension: "page", rowLimit: 2, maxRows: 3 });
    expect(capped).toHaveLength(3);
  });
  it("returns no rows when the response has none, and rejects bad dates and non-ok status", async () => {
    expect(await searchAnalytics(fake([{}]), "T", { ...base, dimension: "query" })).toEqual([]);
    await expect(searchAnalytics(fake([{}]), "T", { ...base, startDate: "yesterday", dimension: "query" })).rejects.toThrow();
    const bad: GscTransport = async () => ({ status: 403, body: '{"error":{"message":"private detail"}}' });
    const err = await searchAnalytics(bad, "T", { ...base, dimension: "query" }).then(() => new Error("did not reject"), (e: Error) => e);
    expect(err.message).toContain("403");
    expect(err.message).not.toContain("private detail");
  });
  it("rejects a malformed row", async () => {
    await expect(searchAnalytics(fake([{ rows: [{ keys: ["a"], clicks: "x" }] }]), "T", { ...base, dimension: "query" })).rejects.toThrow();
  });
});

describe("listSitemaps", () => {
  it("maps string counts to numbers", async () => {
    const out = await listSitemaps(fake([{ sitemap: [{ path: "https://wisentry.us/sitemap.xml", lastSubmitted: "2026-11-01T00:00:00Z", lastDownloaded: "2026-11-16T00:00:00Z", isPending: false, isSitemapsIndex: false, warnings: "1", errors: "0", contents: [{ type: "web", submitted: "12", indexed: "9" }] }] }]), "T", site);
    expect(out).toEqual([{ path: "https://wisentry.us/sitemap.xml", lastSubmitted: "2026-11-01T00:00:00Z", lastDownloaded: "2026-11-16T00:00:00Z", isPending: false, warnings: 1, errors: 0, submitted: 12, indexed: 9 }]);
  });
  it("returns an empty list when none are submitted", async () => {
    expect(await listSitemaps(fake([{}]), "T", site)).toEqual([]);
  });
});

describe("inspectUrl", () => {
  it("posts the URL and site and returns the index status", async () => {
    const seen: Req[] = [];
    const out = await inspectUrl(fake([{ inspectionResult: { indexStatusResult: { verdict: "PASS", coverageState: "Submitted and indexed", robotsTxtState: "ALLOWED", indexingState: "INDEXING_ALLOWED", pageFetchState: "SUCCESSFUL", lastCrawlTime: "2026-11-15T10:00:00Z", googleCanonical: "https://wisentry.us/", userCanonical: "https://wisentry.us/" } } }], seen), "T", site, "https://wisentry.us/");
    expect(out).toMatchObject({ url: "https://wisentry.us/", verdict: "PASS", coverageState: "Submitted and indexed", googleCanonical: "https://wisentry.us/" });
    expect(seen[0].url).toBe("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect");
    expect(JSON.parse(seen[0].body ?? "")).toEqual({ inspectionUrl: "https://wisentry.us/", siteUrl: site });
  });
  it("tolerates a missing index status", async () => {
    expect(await inspectUrl(fake([{ inspectionResult: {} }]), "T", site, "https://wisentry.us/x")).toEqual({ url: "https://wisentry.us/x", verdict: "UNKNOWN" });
  });
});
