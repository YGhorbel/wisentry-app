import { describe, expect, it } from "vitest";
import { competitorAdItems, shortPhrase } from "../src/adlib/items";
import type { AdRecord } from "../src/adlib/types";

/** Synthetic records for fictional advertisers. `runDays` always matches the dates, as the schema requires. */
let n = 0;
function ad(over: Partial<AdRecord> & { days?: number } = {}): AdRecord {
  const days = over.days ?? 10;
  const first = over.firstSeen ?? "2026-03-01";
  const last = new Date(Date.parse(`${first}T00:00:00Z`) + (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const { days: _d, ...rest } = over;
  n++;
  return {
    library: "microsoft", adId: `ad-${n}`, advertiser: "Lumen Example", hook: "Sleep better tonight", offer: "Free 30-night trial",
    firstSeen: first, lastSeen: last, stillRunning: false, runDays: days, region: ["DE"], sourceUrl: `https://adlibrary.api.bingads.microsoft.com/api/v1/Ads/${n}`,
    ...rest,
  };
}

describe("short phrases (never full ad text)", () => {
  it("keeps the first sentence, at most 12 words and 90 characters", () => {
    expect(shortPhrase("Your skin, but calmer. Try it for 14 days.")).toBe("Your skin, but calmer");
    expect(shortPhrase("one two three four five six seven eight nine ten eleven twelve thirteen fourteen")).toBe("one two three four five six seven eight nine ten eleven twelve");
    expect(shortPhrase(`${"x".repeat(200)}`)!.length).toBeLessThanOrEqual(90);
    expect(shortPhrase(null)).toBeNull();
    expect(shortPhrase("  ...  ")).toBeNull();
  });
});

describe("competitor ads items: hooks, offers and how long they run", () => {
  it("groups by competitor and counts the hooks and offers that repeat, most used first", () => {
    const { items } = competitorAdItems([
      ad({ hook: "Sleep better tonight!", offer: "Free 30-night trial", days: 60 }),
      ad({ hook: "sleep better tonight", offer: "10% off your first order", days: 20, stillRunning: true }),
      ad({ hook: "Wake up rested. Every day.", offer: "Free 30-night trial", days: 5 }),
      ad({ advertiser: "Halo Labs", library: "meta", hook: "Your skin, but calmer", offer: null, days: 30, region: ["FR"], sourceUrl: "https://www.facebook.com/ads/library/?id=1" }),
    ]);
    expect(items.map((i) => [i.competitor, i.ads])).toEqual([["lumen-example", 3], ["halo-labs", 1]]);
    const lumen = items[0]!;
    expect(lumen).toMatchObject({ kind: "competitor_ads", advertiser: "Lumen Example", ads: 3, active: 1, libraries: ["microsoft"], regions: ["DE"], sufficient: true });
    expect(lumen.hooks).toEqual([{ text: "Sleep better tonight!", count: 2 }, { text: "Wake up rested", count: 1 }]);
    expect(lumen.offers).toEqual([{ text: "Free 30-night trial", count: 2 }, { text: "10% off your first order", count: 1 }]);
  });

  it("reports the longest and median run length, labelled a hypothesis", () => {
    const { items } = competitorAdItems([ad({ days: 60 }), ad({ days: 20 }), ad({ days: 5 }), ad({ days: 7 })]);
    expect(items[0]!.runLength).toEqual({ longestDays: 60, medianDays: 14, label: "Hypothesis", note: "a long run is a hint, not proof it works" });
  });

  it("keeps the first and last day seen, and up to 5 evidence links, longest run first", () => {
    const records = [1, 2, 3, 4, 5, 6].map((d) => ad({ days: d * 10, firstSeen: `2026-0${d}-01` }));
    const { items } = competitorAdItems(records);
    expect(items[0]!.firstSeen).toBe("2026-01-01");
    expect(items[0]!.lastSeen).toBe(records[5]!.lastSeen);
    expect(items[0]!.evidence).toHaveLength(5);
    expect(items[0]!.evidence[0]).toEqual({ library: "microsoft", adId: records[5]!.adId, sourceUrl: records[5]!.sourceUrl });
  });

  it("marks a competitor with fewer ads than the minimum as not sufficient", () => {
    const { items } = competitorAdItems([ad(), ad()], { minAds: 3 });
    expect(items[0]!.sufficient).toBe(false);
  });

  it("keeps at most topN hooks and offers, and leaves out ads with no text (Google)", () => {
    const { items } = competitorAdItems([
      ad({ hook: "A one" }), ad({ hook: "B two" }), ad({ hook: "C three" }), ad({ hook: "D four" }),
      ad({ library: "google", hook: null, offer: null, sourceUrl: "https://adstransparency.google.com/advertiser/A/creative/C" }),
    ], { topN: 2 });
    expect(items[0]!.hooks).toHaveLength(2);
    expect(items[0]!.offers).toEqual([{ text: "Free 30-night trial", count: 4 }]);
    expect(items[0]!.libraries).toEqual(["google", "microsoft"]);
    expect(items[0]!.ads).toBe(5);
  });

  it("with a competitor list, keeps only those competitors and keys them as the rest of the product does", () => {
    const { items, counts } = competitorAdItems(
      [ad(), ad({ advertiser: "Halo Labs" }), ad({ advertiser: "Someone Else" })],
      { competitors: [{ name: "Lumen Example", domain: "https://www.lumen.example/" }, { name: "Halo Labs" }] },
    );
    expect(items.map((i) => [i.competitor, i.advertiser])).toEqual([["halo-labs", "Halo Labs"], ["lumen.example", "Lumen Example"]]);
    expect(counts.unmatched).toBe(1);
  });

  it("drops records that fail the schema and repeats of the same ad, and counts them with numbers only", () => {
    const a = ad();
    const bad = { ...ad(), runDays: 999 };
    const { items, counts } = competitorAdItems([a, { ...a }, bad]);
    expect(items[0]!.ads).toBe(1);
    expect(counts).toEqual({ records: 3, invalid: 1, duplicates: 1, unmatched: 0 });
  });

  it("is pure: the same input gives the same output, and the input is not changed", () => {
    const records = [ad({ days: 3 }), ad({ advertiser: "Halo Labs" })];
    const copy = structuredClone(records);
    expect(competitorAdItems(records)).toEqual(competitorAdItems(copy));
    expect(records).toEqual(copy);
  });
});
