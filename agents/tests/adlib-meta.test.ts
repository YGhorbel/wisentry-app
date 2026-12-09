import { describe, expect, it } from "vitest";
import { createMetaAdLibrary, mapMetaPage, META_GRAPH_URL, metaArchiveRequest } from "../src/adlib/meta";
import { AdLibraryRefused, type JsonTransport } from "../src/adlib/types";
import { isBannedHost } from "../src/feeds/manifest";
import { META_PAGE } from "./fixtures/adlib/meta";

const q = { advertiser: "Halo Labs", regions: ["FR", "DE"], fromDate: "2026-09-01" };

describe("the Meta Ad Library request (pure, never sent)", () => {
  it("asks ads_archive for all ad types reached in the EEA countries, with the token kept out of the URL", () => {
    const req = metaArchiveRequest(q, "SECRET-TOKEN");
    const url = new URL(req.url);
    expect(url.origin + url.pathname).toBe(META_GRAPH_URL);
    expect(url.searchParams.get("search_terms")).toBe("Halo Labs");
    expect(JSON.parse(url.searchParams.get("ad_reached_countries")!)).toEqual(["DE", "FR"]);
    expect(url.searchParams.get("ad_type")).toBe("ALL");
    expect(url.searchParams.get("ad_active_status")).toBe("ALL");
    expect(url.searchParams.get("ad_delivery_date_min")).toBe("2026-09-01");
    expect(url.searchParams.get("fields")).toContain("ad_creative_bodies");
    expect(req.url).not.toContain("SECRET-TOKEN");
    expect(req.url).not.toMatch(/access_token/);
    expect(req.headers.authorization).toBe("Bearer SECRET-TOKEN");
  });

  it("refuses a non-EEA region before building anything", () => {
    expect(() => metaArchiveRequest({ advertiser: "Halo", regions: ["US"] }, "t")).toThrow();
  });
});

describe("the Meta ArchivedAd mapper (pure, on fixtures)", () => {
  const r = mapMetaPage(META_PAGE, ["DE", "FR"], "2026-11-20");

  it("takes the opening line of the body as the hook and the link title and description as the offer", () => {
    expect(r.ads[0]).toEqual({
      library: "meta", adId: "5550001", advertiser: "Halo Labs", hook: "Your skin, but calmer. Try it for 14 days.",
      offer: "Free 14-day trial · Cancel any time", firstSeen: "2026-09-01", lastSeen: "2026-09-30", stillRunning: false, runDays: 30,
      region: ["DE", "FR"], sourceUrl: "https://www.facebook.com/ads/library/?id=5550001",
    });
  });

  it("falls back to the link title for the hook, and treats a missing stop time as still running", () => {
    expect(r.ads[1]).toMatchObject({ adId: "5550002", hook: "Bundle and save 20%", stillRunning: true, lastSeen: "2026-11-20", runDays: 11 });
  });

  it("never keeps the snapshot URL, which carries the token", () => {
    expect(JSON.stringify(r)).not.toMatch(/access_token|FAKE-TOKEN|render_ad/);
  });

  it("drops an ad with bad dates and counts it", () => {
    expect(r.ads).toHaveLength(2);
    expect(r.counts).toEqual({ listed: 3, dropped_bad_dates: 1, ads: 2 });
  });

  it("refuses a page of the wrong shape", () => {
    expect(() => mapMetaPage({ data: "nope" }, ["DE"], "2026-11-20")).toThrow();
  });
});

describe("the Meta adapter (a stub that refuses)", () => {
  const calls: string[] = [];
  const transport: JsonTransport = async (url) => { calls.push(url); return { status: 200, json: async () => META_PAGE }; };

  it("refuses without the founder's token", () => {
    expect(() => createMetaAdLibrary({ transport })).toThrow(AdLibraryRefused);
    expect(() => createMetaAdLibrary({ transport, token: " " })).toThrow(/not_configured/);
  });

  it("with a token it still refuses before any call, because the Graph host is on the R5 list until the founder approves an exception", async () => {
    expect(isBannedHost(META_GRAPH_URL)).toBe(true);
    const a = createMetaAdLibrary({ transport, token: "SECRET-TOKEN" });
    expect(a.id).toBe("adlib:meta");
    expect(a.paid).toBe(false);
    const err = await a.search(q).catch((e) => e);
    expect(err).toBeInstanceOf(AdLibraryRefused);
    expect(err.reason).toBe("host_banned");
    expect(err.message).not.toContain("SECRET-TOKEN");
    expect(calls).toHaveLength(0);
  });
});
