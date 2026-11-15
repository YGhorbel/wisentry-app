import { describe, expect, it } from "vitest";
import { addDays, categoryOf, citationRollup, windows } from "../src/visibility/citations";
import type { AnswerRow, Citation, Entity } from "../src/visibility/types";

const P = "proj1";
const ent = (kind: Entity["kind"], name: string, domains: string[]): Entity => ({ id: `ent_${name}`, projectId: P, kind, name, domains, aliases: [], entityKey: domains[0] ?? name, source: "user", enabled: true });
const ENTITIES = [ent("brand", "Lumen", ["lumen.example"]), ent("competitor", "Halo", ["halo.example"])];
const cite = (url: string, index = 0, title?: string): Citation => ({ url, title, domain: new URL(url).host, index });
let n = 0;
const ans = (day: string, promptId: string, citations: Citation[], over: Partial<AnswerRow> = {}): AnswerRow => ({
  id: `ans_${++n}`, projectId: P, runId: "r", promptId, engineId: "chatgpt", surface: "api", modelVersion: "m", jobKey: `j${n}`, askedAt: new Date(`${day}T10:00:00Z`), day,
  status: "ok", text: "t", textHash: "h", citations, sources: [], searchQueries: [], inputTokens: 1, outputTokens: 1, costUsd: 0, judgeStatus: "judged", ...over,
});

describe("categoryOf", () => {
  it("uses the tracked entities first, then fixed lists, and falls back to other", () => {
    expect(categoryOf("lumen.example", ENTITIES)).toBe("brand");
    expect(categoryOf("shop.lumen.example", ENTITIES)).toBe("brand");
    expect(categoryOf("halo.example", ENTITIES)).toBe("competitor");
    expect(categoryOf("www.reddit.com", ENTITIES)).toBe("social");
    expect(categoryOf("old.reddit.com", ENTITIES)).toBe("social");
    expect(categoryOf("trustpilot.com", ENTITIES)).toBe("reviews");
    expect(categoryOf("nih.gov", ENTITIES)).toBe("institutional");
    expect(categoryOf("ox.ac.uk", ENTITIES)).toBe("other"); // no guess for a TLD we do not list
    expect(categoryOf("byrdie.com", ENTITIES)).toBe("other"); // editorial has no source list yet
    expect(categoryOf("notlumen.example", ENTITIES)).toBe("other"); // a suffix match needs the dot
  });
  it("lets a tracked entity win over a list (a brand hosted on a social domain)", () => {
    expect(categoryOf("youtube.com", [ent("competitor", "Tube", ["youtube.com"])])).toBe("competitor");
  });
});

describe("windows", () => {
  it("is the range ending today and the same length before it", () => {
    expect(windows("2026-11-10", 7)).toEqual({ from: "2026-11-04", prevFrom: "2026-10-28" });
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("citationRollup", () => {
  const today = "2026-11-10";
  const answers = [
    // current window (2026-11-04 .. 2026-11-10), 7 days
    ans("2026-11-10", "p1", [cite("https://byrdie.com/best", 0, "Best serums"), cite("https://reddit.com/r/x/1", 1, "Thread"), cite("https://lumen.example/a", 2)]),
    ans("2026-11-09", "p2", [cite("https://byrdie.com/best", 0, "Best serums (again)"), cite("https://halo.example/p", 1, "Halo")]),
    ans("2026-11-09", "p1", [cite("https://byrdie.com/other", 1)]),
    ans("2026-11-05", "p1", []),
    // previous window (2026-10-28 .. 2026-11-03)
    ans("2026-11-02", "p1", [cite("https://byrdie.com/best", 0), cite("https://byrdie.com/old", 0), cite("https://reddit.com/r/x/1", 1)]),
    ans("2026-11-01", "p1", [cite("https://byrdie.com/old", 0)]),
    // outside both windows, failed, and skipped answers must not count
    ans("2026-10-20", "p1", [cite("https://byrdie.com/best", 0)]),
    ans("2026-11-10", "p1", [cite("https://byrdie.com/best", 0)], { status: "failed" }),
  ];
  const r = citationRollup(answers, ENTITIES, { today, rangeDays: 7 });

  it("counts only ok answers inside the window", () => {
    expect(r.window).toEqual({ from: "2026-11-04", to: "2026-11-10", days: 7 });
    expect(r.answers).toBe(4);
    expect(r.answersWithCitations).toBe(3);
    expect(r.total).toBe(6);
    expect(r.byDay).toEqual([{ day: "2026-11-09", count: 3 }, { day: "2026-11-10", count: 3 }]);
    expect(r.byDayCategory).toEqual([
      { day: "2026-11-09", counts: { brand: 0, competitor: 1, social: 0, institutional: 0, reviews: 0, other: 2 } },
      { day: "2026-11-10", counts: { brand: 1, competitor: 0, social: 1, institutional: 0, reviews: 0, other: 1 } },
    ]);
  });
  it("ranks domains with share, category and the change against the previous window", () => {
    expect(r.domains.map((d) => [d.domain, d.count])).toEqual([["byrdie.com", 3], ["halo.example", 1], ["lumen.example", 1], ["reddit.com", 1]]);
    const byrdie = r.domains[0];
    expect(byrdie).toMatchObject({ share: 0.5, category: "other", exampleTitle: "Best serums" });
    expect(byrdie.changePercent).toBe(0); // 3 now, 3 before (best, old, old)
    expect(r.domains.find((d) => d.domain === "reddit.com")?.changePercent).toBe(0); // 1 now, 1 before
    expect(r.domains.find((d) => d.domain === "halo.example")?.changePercent).toBeNull(); // nothing before
  });
  it("describes each URL: count, prompts, mean position (1 = first) and whether it is new", () => {
    const best = r.urls.find((u) => u.url === "https://byrdie.com/best")!;
    expect(best).toMatchObject({ count: 2, promptCount: 2, avgPosition: 1, isNew: false, domain: "byrdie.com" });
    const other = r.urls.find((u) => u.url === "https://byrdie.com/other")!;
    expect(other).toMatchObject({ count: 1, promptCount: 1, avgPosition: 2, isNew: true, title: "byrdie.com" });
    expect(r.urls[0].url).toBe("https://byrdie.com/best");
  });
  it("splits the shares by category and they add up to the total", () => {
    const cats = Object.fromEntries(r.categories.map((c) => [c.key, c.count]));
    expect(cats).toEqual({ brand: 1, competitor: 1, social: 1, institutional: 0, reviews: 0, other: 3 });
    expect(r.categories.reduce((s, c) => s + c.share, 0)).toBeCloseTo(1, 3);
  });
  it("returns zeros and no rows when nothing was cited, never NaN", () => {
    const e = citationRollup([], ENTITIES, { today, rangeDays: 30 });
    expect(e).toMatchObject({ answers: 0, total: 0, domains: [], urls: [], byDay: [] });
    expect(e.categories.every((c) => c.share === 0)).toBe(true);
  });
  it("keeps the longest list the caller asked for", () => {
    const many = citationRollup([ans("2026-11-10", "p1", [cite("https://a.example/1"), cite("https://b.example/1", 1), cite("https://c.example/1", 2)])], ENTITIES, { today, rangeDays: 7, maxDomains: 2, maxUrls: 1 });
    expect(many.domains).toHaveLength(2);
    expect(many.urls).toHaveLength(1);
    expect(many.total).toBe(3); // totals still cover everything
  });
});
