import { describe, expect, it } from "vitest";
import { CRAWL_PAGE_CAP_MAX, CrawlPageCap, crawlCapSetting, effectivePageCap } from "../src/crawl-cap";
import { MAX_PAGE_CAP } from "../src/seo/types";
import { memoryVisStore } from "../src/visibility/store-memory";
import { DEFAULT_SETTINGS } from "../src/visibility/types";

describe("crawl page cap setting", () => {
  it("never allows more than the crawl's hard ceiling", () => {
    expect(CRAWL_PAGE_CAP_MAX).toBe(MAX_PAGE_CAP);
  });
  it("accepts whole numbers from 1 to the ceiling only", () => {
    for (const ok of [1, 25, CRAWL_PAGE_CAP_MAX]) expect(CrawlPageCap.safeParse(ok).success).toBe(true);
    for (const bad of [0, -1, 1.5, CRAWL_PAGE_CAP_MAX + 1, "20", Number.NaN, Infinity]) expect(CrawlPageCap.safeParse(bad).success).toBe(false);
  });
  it("is the lower of the setting and the ceiling", () => {
    expect(effectivePageCap(20, 50)).toBe(20);
    expect(effectivePageCap(150, 50)).toBe(50);
    expect(effectivePageCap(150, 100)).toBe(100);
  });
  it("falls back to the ceiling when the project has no setting", () => {
    expect(effectivePageCap(null, 50)).toBe(50);
    expect(effectivePageCap(undefined, 100)).toBe(100);
  });
  it("ignores a stored value that is not a valid cap, so a bad row can never raise or zero the cap", () => {
    expect(effectivePageCap(0, 50)).toBe(50);
    expect(effectivePageCap(-3, 50)).toBe(50);
    expect(effectivePageCap(2.5, 50)).toBe(50);
  });
  it("reads the project's own setting from the settings store", async () => {
    const store = memoryVisStore();
    const read = crawlCapSetting(store);
    expect(await read("p1")).toBeNull();
    await store.saveSettings({ ...DEFAULT_SETTINGS("p1"), crawlPageCap: 12 });
    expect(await read("p1")).toBe(12);
    expect(await read("p2")).toBeNull();
  });
});
