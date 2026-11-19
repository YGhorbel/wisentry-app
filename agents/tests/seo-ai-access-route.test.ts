// GET /seo/ai-access: the latest crawl's AI bot table, llms.txt result and log evidence. Fake stores only.
import { beforeEach, describe, expect, it } from "vitest";
import { auditAiAccess } from "../src/seo/ai-access";
import { createSeoRoutes } from "../src/seo/routes";
import { memCrawlStore, type CrawlStore } from "../src/seo/store";
import { memGscStore } from "../src/seo/gsc/store";
import type { SiteCrawl } from "../src/seo/types";
import { memCrawlerStore, type CrawlerStore } from "../src/traffic/logs/store";

const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const ctx = (url: string, headers: Record<string, string>) => {
  const h = new Headers(headers);
  return { req: { header: (n: string) => h.get(n) ?? undefined, url, raw: new Request(url, { headers: h }) }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
};
const crawl = (withAccess = true): SiteCrawl => ({
  startUrl: "https://a.test/", origin: "https://a.test", startedAt: "2026-11-17T10:00:00Z", finishedAt: "2026-11-17T10:01:00Z", pageCap: 50, capped: false, robotsFound: true, sitemapUrls: 0, blockedByRobots: 0,
  pages: [], issues: [], counts: { error: 0, warning: 0, info: 0 },
  ...(withAccess ? { aiAccess: { robots: "found" as const, bots: auditAiAccess("User-agent: GPTBot\nDisallow: /\n", ["/"]), llms: { state: "present" as const, bytes: 12, hasH1: true } } } : {}),
});

let cr: CrawlStore, logs: CrawlerStore, routes: Route[];
const get = async (qs = "", headers: Record<string, string> = good) => {
  const route = routes.find((r) => r.method === "GET" && r.path === "/seo/ai-access")!;
  const res = await route.handler(ctx(`http://agents/seo/ai-access${qs}`, headers));
  return { status: res.status, body: (await res.json()) as any };
};
beforeEach(() => {
  cr = memCrawlStore();
  logs = memCrawlerStore();
  routes = createSeoRoutes({ gsc: memGscStore(), crawl: cr, internalToken: token, crawlerLogs: logs, now: () => new Date("2026-11-17T12:00:00Z") }) as unknown as Route[];
});

describe("GET /seo/ai-access", () => {
  it("refuses callers without the token or identity", async () => {
    expect((await get("", {})).status).toBe(403);
    expect((await get("", { ...good, authorization: "Bearer nope" })).status).toBe(403);
  });
  it("rejects a run id that is not a crawl run id", async () => {
    expect((await get("?run=nope")).status).toBe(400);
  });
  it("is 404 without a crawl, or when the crawl predates the audit", async () => {
    expect((await get()).status).toBe(404);
    await cr.save("dev-project", crawl(false));
    expect((await get()).status).toBe(404);
  });
  it("is 404 for a run that is not the project's latest", async () => {
    await cr.save("dev-project", crawl());
    expect((await get("?run=crawl_aaaaaaaaaaaaaaaaaaaa")).status).toBe(404);
  });
  it("adds the Google-Extended help note to its row only, and the RFC help text when robots.txt was unreadable", async () => {
    await cr.save("dev-project", crawl());
    const ok = await get();
    expect(ok.body.bots.find((b: any) => b.bot === "Google-Extended")).toMatchObject({ purpose: "training", note: "Also controls grounding in Gemini Apps and Vertex AI." });
    expect(ok.body.bots.find((b: any) => b.bot === "GPTBot")).not.toHaveProperty("note");
    expect(ok.body).not.toHaveProperty("robotsHelp");
    await cr.save("dev-project", { ...crawl(), finishedAt: "2026-11-18T10:00:00Z", aiAccess: { robots: "error", bots: [], llms: { state: "present" } } });
    const err = await get();
    expect(err.body).toMatchObject({ robots: "error", bots: [], robotsHelp: "Crawlers that follow RFC 9309 treat a 5xx robots.txt as blocking the whole site." });
  });
  it("returns the bot table, the llms result and evidence; no_log_data without log rows", async () => {
    const id = await cr.save("dev-project", crawl());
    const r = await get(`?run=${id}`);
    expect(r.status).toBe(200);
    expect(r.body.runId).toBe(id);
    expect(r.body.robots).toBe("found");
    expect(r.body.bots.find((b: any) => b.bot === "GPTBot")).toMatchObject({ state: "blocked" });
    expect(r.body.llms).toEqual({ state: "present", bytes: 12, hasH1: true });
    expect(r.body.evidence).toEqual({ noLogData: true, bots: [] });
  });
  it("adds verified-hit evidence from the last 28 days, only for the caller's project", async () => {
    await cr.save("dev-project", crawl());
    const row = (day: string, verified: number) => ({ day, path: "/", kind: "crawler" as const, vendor: "OpenAI", name: "GPTBot", purpose: "training" as const, claimed: 1, verified });
    await logs.replaceDays("dev-project", ["2026-11-10", "2026-09-01"], [row("2026-11-10", 4), row("2026-09-01", 99)]);
    await logs.replaceDays("other", ["2026-11-10"], [row("2026-11-10", 7)]);
    const gpt = (await get()).body.evidence.bots.find((b: any) => b.bot === "GPTBot");
    expect(gpt).toMatchObject({ verified: 4, daysSeen: 1, lastDay: "2026-11-10", blockedButCrawling: true });
  });
  it("evidence is null when no log store is wired", async () => {
    routes = createSeoRoutes({ gsc: memGscStore(), crawl: cr, internalToken: token }) as unknown as Route[];
    await cr.save("dev-project", crawl());
    expect((await get()).body.evidence).toBeNull();
  });
});
