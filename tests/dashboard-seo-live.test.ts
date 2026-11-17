import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createLiveSource } from "@/server/dashboard/live";

const cfg = { baseUrl: "http://agents.local:4111", token: "tok_secret_value_1234567890", timeoutMs: 50 };
const SESSION = { userId: "dev-user", projectId: "dev-project" };
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
const q = { projectId: "dev-project", range: 30 as const, model: "all" as const };

const gsc = {
  siteUrl: "sc-domain:lumen.example", startDate: "2026-10-20", endDate: "2026-11-16", windowDays: 28, pulledAt: "2026-11-17T09:00:00.000Z",
  totals: { clicks: 40, impressions: 400, ctr: 0.1, position: 4 },
  queries: [{ key: "vitamin c serum", clicks: 30, impressions: 300, ctr: 0.1, position: 4.2 }],
  pages: [{ key: "https://lumen.example/serum?x=1", clicks: 30, impressions: 300, ctr: 0.1, position: 5 }],
  sitemaps: { count: 1, submitted: 10, indexed: 8, errors: 0, warnings: 1 },
};
const crawl = {
  origin: "https://lumen.example", finishedAt: "2026-11-17T10:01:00.000Z", pages: 12, capped: false, counts: { error: 2, warning: 1, info: 0 },
  issues: [
    { kind: "title_missing", severity: "error", count: 2, pageUrls: ["https://lumen.example/a", "https://lumen.example/b"] },
    { kind: "h1_multiple", severity: "warning", count: 1, pageUrls: ["https://lumen.example/c"] },
  ],
};
const live = (fetchFn: typeof fetch) => createLiveSource({ cfg, session: SESSION, fetchFn });

describe("live SEO section", () => {
  it("asks the agents server for the range and maps Search Console and crawl data", async () => {
    const calls: string[] = [];
    const r = await live((async (url: string) => { calls.push(url); return res(200, { gsc, crawl }); }) as unknown as typeof fetch).seo(q);
    expect(calls).toEqual(["http://agents.local:4111/seo/view?range=30"]);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.isSample).toBe(false);
    expect(r.mode).toBe("live");
    expect(r.asOf).toBe("2026-11-17T10:01:00.000Z");
    const d = r.data;
    expect(d.summary).toMatchObject({ clicks: 40, impressions: 400, ctr: 0.1, avgPosition: 4 });
    expect(d.keywords).toEqual([{ keyword: "vitamin c serum", position: 4.2, change: 0, volume: 0, intent: "", url: "" }]);
    expect(d.pages).toEqual([{ path: "/serum", clicks: 30, impressions: 300, ctr: 0.1, position: 5, change: 0 }]);
    expect(d.technical.map((t) => [t.severity, t.title.startsWith("2 ") || t.title.startsWith("1 ")])).toEqual([["high", true], ["medium", true]]);
    expect(d.technical[0].detail).toContain("/a");
    expect(d.technical[0].action).not.toBe("");
    expect(d.coverage).toMatchObject({ gsc: { windowDays: 28, startDate: "2026-10-20" }, crawl: { pages: 12 } });
  });

  it("leaves the parts that have no source empty instead of inventing them", async () => {
    const r = await live((async () => res(200, { gsc, crawl }) ) as unknown as typeof fetch).seo(q);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.data.traffic).toEqual([]);
    expect(r.data.backlinks).toEqual([]);
    expect(r.data.devices).toEqual([]);
    expect(r.data.countries).toEqual([]);
    expect(r.data.crossChannel).toEqual([]);
    expect(r.data.summary).toMatchObject({ referringDomains: 0, backlinks: 0, clicksChange: 0, impressionsChange: 0 });
  });

  it("works with only a crawl, or only Search Console", async () => {
    const a = await live((async () => res(200, { gsc: null, crawl })) as unknown as typeof fetch).seo(q);
    if (a.status !== "ok") throw new Error("expected ok");
    expect(a.data.keywords).toEqual([]);
    expect(a.data.summary.clicks).toBe(0);
    expect(a.data.coverage?.gsc).toBeNull();
    const b = await live((async () => res(200, { gsc, crawl: null })) as unknown as typeof fetch).seo(q);
    if (b.status !== "ok") throw new Error("expected ok");
    expect(b.data.technical).toEqual([]);
    expect(b.asOf).toBe("2026-11-17T09:00:00.000Z");
  });

  it("is empty when the project has no SEO data", async () => {
    expect(await live((async () => res(404, {})) as unknown as typeof fetch).seo(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
    expect(await live((async () => res(200, { gsc: null, crawl: null })) as unknown as typeof fetch).seo(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
    expect(await createLiveSource().seo(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
  });

  it("reports errors, never sample numbers", async () => {
    expect(await live((async () => res(503, {})) as unknown as typeof fetch).seo(q)).toEqual({ status: "error", mode: "live", code: "unavailable" });
    expect(await live((async () => res(429, {})) as unknown as typeof fetch).seo(q)).toEqual({ status: "error", mode: "live", code: "rate_limited" });
    expect(await live((async () => res(200, { gsc: { nope: 1 }, crawl: null })) as unknown as typeof fetch).seo(q)).toEqual({ status: "error", mode: "live", code: "bad_data" });
  });
});
