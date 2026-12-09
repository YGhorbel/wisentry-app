import { describe, expect, it } from "vitest";
import {
  AD_LIBRARIES, AdQuerySchema, AdRecordSchema, EEA_COUNTRIES, cleanAdText, eeaOnly, normaliseRecord, runDaysOf, toDay,
} from "../src/adlib/types";

/** #178: every official route returns commercial (non-political) ads only for ads served in the EU or EEA, so that is all we read. */
describe("the EEA boundary", () => {
  it("lists the 27 EU members plus Iceland, Liechtenstein and Norway, and nothing else", () => {
    expect(EEA_COUNTRIES).toHaveLength(30);
    for (const c of ["DE", "FR", "IE", "IS", "LI", "NO"]) expect(EEA_COUNTRIES, c).toContain(c);
    for (const c of ["GB", "CH", "TR", "US"]) expect(EEA_COUNTRIES, c).not.toContain(c);
  });

  it("keeps only EEA codes, upper-cased, sorted and unique", () => {
    expect(eeaOnly(["fr", "US", "DE", "FR", "GB", "TR"])).toEqual(["DE", "FR"]);
    expect(eeaOnly(["US"])).toEqual([]);
  });

  it("refuses a query for a region outside the EEA, or with no region", () => {
    expect(AdQuerySchema.safeParse({ advertiser: "Lumen", regions: ["DE"] }).success).toBe(true);
    expect(AdQuerySchema.safeParse({ advertiser: "Lumen", regions: ["DE", "US"] }).success).toBe(false);
    expect(AdQuerySchema.safeParse({ advertiser: "Lumen", regions: ["GB"] }).success).toBe(false);
    expect(AdQuerySchema.safeParse({ advertiser: "Lumen", regions: [] }).success).toBe(false);
  });

  it("refuses an empty or long advertiser, an unknown key and a bad fromDate", () => {
    expect(AdQuerySchema.safeParse({ advertiser: " ", regions: ["DE"] }).success).toBe(false);
    expect(AdQuerySchema.safeParse({ advertiser: "x".repeat(101), regions: ["DE"] }).success).toBe(false);
    expect(AdQuerySchema.safeParse({ advertiser: "Lumen", regions: ["DE"], extra: 1 }).success).toBe(false);
    expect(AdQuerySchema.safeParse({ advertiser: "Lumen", regions: ["DE"], fromDate: "2026-13-01" }).success).toBe(false);
    expect(AdQuerySchema.parse({ advertiser: " Lumen ", regions: ["de"], fromDate: "2026-01-01" })).toEqual({ advertiser: "Lumen", regions: ["DE"], fromDate: "2026-01-01" });
  });
});

describe("dates and run length", () => {
  it("reads a day from a date or a timestamp, and nothing else", () => {
    expect(toDay("2026-03-01")).toBe("2026-03-01");
    expect(toDay("2026-03-01T08:00:00+0000")).toBe("2026-03-01");
    expect(toDay("2026-02-30")).toBeUndefined();
    expect(toDay("March 1")).toBeUndefined();
    expect(toDay(undefined)).toBeUndefined();
    expect(toDay(20260301)).toBeUndefined();
  });

  it("counts run length in whole days, both ends included", () => {
    expect(runDaysOf("2026-03-01", "2026-03-01")).toBe(1);
    expect(runDaysOf("2026-03-01", "2026-03-31")).toBe(31);
    expect(runDaysOf("2026-03-31", "2026-03-01")).toBeUndefined();
  });
});

describe("ad text", () => {
  it("drops control characters, collapses spaces and caps the length", () => {
    expect(cleanAdText("  Save\u0000 time\n\nevery   day ")).toBe("Save time every day");
    expect(cleanAdText("")).toBeNull();
    expect(cleanAdText(undefined)).toBeNull();
    expect(cleanAdText(42)).toBeNull();
    expect(cleanAdText("a".repeat(900))!.length).toBe(500);
  });
});

describe("the normalised ad record", () => {
  const raw = {
    library: "microsoft" as const, adId: "123", advertiser: "Lumen Example", hook: "Sleep better tonight", offer: "Free 30-night trial",
    firstSeen: "2026-03-01", lastSeen: "2026-03-10", stillRunning: false, region: ["FR", "DE", "US"],
    sourceUrl: "https://adlibrary.microsoft.com/ad/123",
  };

  it("names the three libraries built now (TikTok is later)", () => {
    expect([...AD_LIBRARIES]).toEqual(["google", "meta", "microsoft"]);
  });

  it("computes run length and keeps EEA regions only", () => {
    expect(normaliseRecord(raw)).toEqual({ ok: true, record: { ...raw, region: ["DE", "FR"], runDays: 10 } });
  });

  it("drops a record with no EEA region, with bad dates or with no advertiser, and says which", () => {
    expect(normaliseRecord({ ...raw, region: ["US", "GB"] })).toEqual({ ok: false, drop: "no_eea_region" });
    expect(normaliseRecord({ ...raw, firstSeen: "2026-03-11" })).toEqual({ ok: false, drop: "bad_dates" });
    expect(normaliseRecord({ ...raw, lastSeen: "soon" })).toEqual({ ok: false, drop: "bad_dates" });
    expect(normaliseRecord({ ...raw, advertiser: " " })).toEqual({ ok: false, drop: "bad_shape" });
  });

  it("refuses a source URL that is not https or carries a token", () => {
    expect(normaliseRecord({ ...raw, sourceUrl: "http://adlibrary.microsoft.com/ad/123" })).toEqual({ ok: false, drop: "bad_shape" });
    expect(normaliseRecord({ ...raw, sourceUrl: "https://www.facebook.com/ads/archive/render_ad/?id=1&access_token=abc" })).toEqual({ ok: false, drop: "bad_shape" });
  });

  it("drops an empty or malformed source URL instead of throwing", () => {
    expect(normaliseRecord({ ...raw, sourceUrl: "" })).toEqual({ ok: false, drop: "bad_shape" });
    expect(normaliseRecord({ ...raw, sourceUrl: "not a url" })).toEqual({ ok: false, drop: "bad_shape" });
  });

  it("the schema is strict and requires runDays to match the dates", () => {
    const record = { ...raw, region: ["DE"], runDays: 10 };
    expect(AdRecordSchema.safeParse(record).success).toBe(true);
    expect(AdRecordSchema.safeParse({ ...record, runDays: 3 }).success).toBe(false);
    expect(AdRecordSchema.safeParse({ ...record, spend: 1 }).success).toBe(false);
    expect(AdRecordSchema.safeParse({ ...record, region: ["US"] }).success).toBe(false);
  });
});
