import { describe, expect, it } from "vitest";
import { REDDIT_ANCHORS } from "../src/listener/reddit-anchors";
import { ageFromPageText, estimateRedditDate, gate, postedAt } from "../src/listener/freshness";

const FETCHED = new Date("2026-11-03T12:00:00Z");
const NOW = new Date("2026-11-04T12:00:00Z");
const day = 86_400_000;

describe("ageFromPageText", () => {
  it('reads "3 days ago" relative to fetchedAt, not to now', () => {
    expect(ageFromPageText("Posted 3 days ago by someone", FETCHED)?.getTime()).toBe(FETCHED.getTime() - 3 * day);
  });
  it('reads "2y ago", "5 hours ago" and "Mar 4, 2025"', () => {
    expect(ageFromPageText("x 2y ago", FETCHED)?.getTime()).toBe(FETCHED.getTime() - 2 * 365 * day);
    expect(ageFromPageText("5 hours ago", FETCHED)?.getTime()).toBe(FETCHED.getTime() - 5 * 3_600_000);
    expect(ageFromPageText("on Mar 4, 2025 someone", FETCHED)?.toISOString().slice(0, 10)).toBe("2025-03-04");
    expect(ageFromPageText("date 2025-03-04", FETCHED)?.toISOString().slice(0, 10)).toBe("2025-03-04");
  });
  it("ignores dates after the first 2000 characters", () => {
    expect(ageFromPageText("a".repeat(2100) + " 3 days ago", FETCHED)).toBeUndefined();
  });
  it("returns undefined when there is no date text", () => expect(ageFromPageText("no date here", FETCHED)).toBeUndefined());
});

describe("estimateRedditDate", () => {
  it("is exact on an anchor", () => {
    const [id, date] = REDDIT_ANCHORS[5];
    expect(estimateRedditDate(id)?.toISOString().slice(0, 10)).toBe(date);
  });
  it("is monotonic between anchors", () => {
    const a = estimateRedditDate("1x07y50")!, b = estimateRedditDate("1x34jxm")!, mid = estimateRedditDate("1x1abcd")!;
    expect(mid.getTime()).toBeGreaterThanOrEqual(a.getTime());
    expect(mid.getTime()).toBeLessThanOrEqual(b.getTime());
  });
  it("is undefined outside the anchor range", () => {
    expect(estimateRedditDate("1zzzzzz")).toBeUndefined();
    expect(estimateRedditDate("100")).toBeUndefined();
    expect(estimateRedditDate("not-an-id!")).toBeUndefined();
  });
});

describe("postedAt and gate", () => {
  it("prefers source date, then page text, then id estimate, else unknown", () => {
    expect(postedAt({ sourceDate: "2026-11-01T00:00:00Z", pageText: "9 days ago", fetchedAt: FETCHED, url: "https://www.reddit.com/r/x/comments/1xkvvn0/t" }).basis).toBe("source");
    expect(postedAt({ pageText: "9 days ago", fetchedAt: FETCHED, url: "https://www.reddit.com/r/x/comments/1xkvvn0/t" }).basis).toBe("page_text");
    expect(postedAt({ url: "https://www.reddit.com/r/x/comments/1xkvvn0/t" }).basis).toBe("id_estimate");
    expect(postedAt({ url: "https://example.org/a" })).toEqual({ at: undefined, basis: "unknown" });
  });
  it("gate uses the injected clock and a 14-day default", () => {
    expect(gate(new Date(NOW.getTime() - 3 * day), NOW)).toBe("fresh");
    expect(gate(new Date(NOW.getTime() - 15 * day), NOW)).toBe("stale");
    expect(gate(new Date(NOW.getTime() - 15 * day), NOW, 30)).toBe("fresh");
    expect(gate(undefined, NOW)).toBe("unknown");
  });
  it("a 2015-era thread id is stale before any fetch", () => {
    const p = postedAt({ url: "https://www.reddit.com/r/x/comments/49qaqr/t" });
    expect(gate(p.at, NOW)).toBe("stale");
  });

  it("the committed anchors reach 2026-11-07: exact on a new anchor, estimated between, unknown past the last one", async () => {
    const { REDDIT_ANCHORS } = await import("../src/listener/reddit-anchors");
    const ids = REDDIT_ANCHORS.map(([id]) => parseInt(id, 36));
    expect(ids).toEqual([...ids].sort((a, b) => a - b)); // ids must grow, or interpolation breaks
    const dates = REDDIT_ANCHORS.map(([, d]) => Date.parse(d));
    expect(dates).toEqual([...dates].sort((a, b) => a - b));
    expect(estimateRedditDate("1xq8s70")?.toISOString().slice(0, 10)).toBe("2026-11-07");
    const between = estimateRedditDate("1xnc000"); // between 2026-11-04 and 2026-11-05 anchors
    expect(between && between.getTime() > Date.parse("2026-11-03") && between.getTime() < Date.parse("2026-11-06")).toBe(true);
    expect(estimateRedditDate("1xzzzzz")).toBeUndefined();
    expect(REDDIT_ANCHORS).toHaveLength(24);
  });
});
