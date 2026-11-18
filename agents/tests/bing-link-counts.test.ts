import { describe, expect, it } from "vitest";
import type { BingTransport } from "../src/seo/bing/auth";
import { linkCounts } from "../src/seo/bing/client";
import { pullBing } from "../src/seo/bing/pull";
import { memBingStore } from "../src/seo/bing/store";

const KEY = "k3y-secret-value";
const site = "https://wisentry.us/";
const now = new Date("2026-11-17T12:00:00Z");

// Shape per the Microsoft docs sample (checked 2026-11-17): {"d":{"Links":[{"Count":14,"Url":"..."}],"TotalPages":3}}.
const lc = (links: { Count: number; Url: string }[], TotalPages: number) => JSON.stringify({ d: { __type: "LinkCounts:#Microsoft.Bing.Webmaster.Api", Links: links, TotalPages } });

function fake(handler: (page: number) => { status: number; body: string }) {
  const seen: string[] = [];
  const t: BingTransport = async (r) => {
    seen.push(r.url);
    const page = Number(new URL(r.url).searchParams.get("page"));
    return handler(page);
  };
  return { t, seen };
}

describe("linkCounts", () => {
  it("reads every page up to TotalPages and sends siteUrl and page", async () => {
    const f = fake((p) => ({ status: 200, body: lc([{ Count: 14 - p, Url: `https://wisentry.us/p${p}` }], 3) }));
    const r = await linkCounts(f.t, KEY, site);
    expect(r).toEqual({ status: "ok", pages: [{ url: "https://wisentry.us/p0", count: 14 }, { url: "https://wisentry.us/p1", count: 13 }, { url: "https://wisentry.us/p2", count: 12 }], total: 39 });
    expect(f.seen).toHaveLength(3);
    expect(f.seen[0]).toContain("/GetLinkCounts?");
    expect(f.seen[0]).toContain("siteUrl=https%3A%2F%2Fwisentry.us%2F");
    expect(f.seen[1]).toContain("page=1");
  });

  it("stops at the page cap", async () => {
    const f = fake(() => ({ status: 200, body: lc([{ Count: 1, Url: "https://wisentry.us/a" }], 500) }));
    const r = await linkCounts(f.t, KEY, site, 4);
    expect(f.seen).toHaveLength(4);
    expect(r.status).toBe("ok");
  });

  it("is no_data for an error status, without the key", async () => {
    const r = await linkCounts(fake(() => ({ status: 403, body: `{"Message":"echo ${KEY} site not verified"}` })).t, KEY, site);
    expect(r).toEqual({ status: "no_data", reason: "Bing request failed (status 403)" });
    expect(JSON.stringify(r)).not.toContain(KEY);
  });

  it.each([
    ["empty links", lc([], 0)],
    ["null data", JSON.stringify({ d: null })],
    ["not json", "<html>"],
    ["links missing", JSON.stringify({ d: { TotalPages: 1 } })],
  ])("is no_data for %s", async (_n, body) => {
    const r = await linkCounts(fake(() => ({ status: 200, body })).t, KEY, site);
    expect(r.status).toBe("no_data");
    expect(r).not.toHaveProperty("pages");
  });

  it("is no_data when the transport throws, without the key", async () => {
    const t: BingTransport = async (x) => { throw new Error(`boom ${x.url}`); };
    const r = await linkCounts(t, KEY, site);
    expect(r.status).toBe("no_data");
    expect(JSON.stringify(r)).not.toContain(KEY);
  });

  it("drops malformed rows and keeps a later-page failure as partial data", async () => {
    const f = fake((p) => p === 0
      ? { status: 200, body: lc([{ Count: 5, Url: "https://wisentry.us/a" }, { Count: -2, Url: "https://wisentry.us/neg" }, { Count: 1, Url: "" }], 2) }
      : { status: 500, body: "{}" });
    expect(await linkCounts(f.t, KEY, site)).toEqual({ status: "ok", pages: [{ url: "https://wisentry.us/a", count: 5 }], total: 5 });
  });
});

describe("pullBing with link counts", () => {
  const base = (t: BingTransport) => ({ config: { configured: true as const, apiKey: KEY }, transport: t, store: memBingStore(), projectId: "p1", siteUrl: site, now });
  const withLinks = (linkRes: { status: number; body: string }): BingTransport => async (r) => {
    if (r.url.includes("/GetLinkCounts?")) return linkRes;
    return { status: 200, body: JSON.stringify({ d: [] }) };
  };

  it("stores link counts and reports ok", async () => {
    const i = base(withLinks({ status: 200, body: lc([{ Count: 7, Url: "https://wisentry.us/" }], 1) }));
    const r = await pullBing(i);
    expect(r).toMatchObject({ status: "ok", linkCounts: "ok", linkPages: 1 });
    expect((await i.store.latest("p1"))?.pull.linkCounts).toEqual([{ url: "https://wisentry.us/", count: 7 }]);
  });

  it("reports no_data and stores no link rows, but the pull still succeeds", async () => {
    const i = base(withLinks({ status: 403, body: "{}" }));
    const r = await pullBing(i);
    expect(r).toMatchObject({ status: "ok", linkCounts: "no_data", linkPages: 0 });
    expect((await i.store.latest("p1"))?.pull.linkCounts).toBeUndefined();
  });
});
