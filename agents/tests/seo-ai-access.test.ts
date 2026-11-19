// AI crawler audit: robots.txt per AI bot, llms.txt, crawl evidence from the A14 log counts. Fakes only, no network.
import { describe, expect, it } from "vitest";
import type { Transport } from "../src/brief/fetch";
import { AI_CRAWLERS } from "../src/traffic/sources";
import type { CrawlerRow } from "../src/traffic/classify";
import { AI_ACCESS_BOTS, aiAccessIssues, auditAiAccess, crawlEvidence, type AiAccess } from "../src/seo/ai-access";
import { crawlSite } from "../src/seo/crawl";

const state = (rows: ReturnType<typeof auditAiAccess>, bot: string) => rows.find((r) => r.bot === bot)!;

describe("AI_ACCESS_BOTS", () => {
  it("holds every A14 crawler and the robots-only Google-Extended token, with no duplicates", () => {
    const names = AI_ACCESS_BOTS.map((b) => b.bot);
    for (const c of AI_CRAWLERS) expect(names).toContain(c.bot);
    expect(names).toContain("Google-Extended");
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("auditAiAccess", () => {
  const paths = ["/", "/blog/a", "/pricing"];
  it("is allowed everywhere when robots.txt says nothing about the bot", () => {
    const r = auditAiAccess("User-agent: *\nDisallow: /private\n", paths);
    expect(state(r, "GPTBot")).toMatchObject({ state: "allowed", pagesBlocked: 0, pagesChecked: 3, vendor: "OpenAI", purpose: "training" });
  });
  it("an own group beats the * group", () => {
    const r = auditAiAccess("User-agent: *\nDisallow: /\n\nUser-agent: GPTBot\nAllow: /\n", paths);
    expect(state(r, "GPTBot").state).toBe("allowed");
    expect(state(r, "ClaudeBot").state).toBe("blocked"); // no own group: falls back to *
  });
  it("is blocked when every checked path is disallowed", () => {
    const r = auditAiAccess("User-agent: PerplexityBot\nDisallow: /\n", paths);
    expect(state(r, "PerplexityBot")).toMatchObject({ state: "blocked", pagesBlocked: 3, pagesChecked: 3 });
    expect(state(r, "Perplexity-User").state).toBe("allowed");
  });
  it("is partial when only some paths are disallowed", () => {
    const r = auditAiAccess("User-agent: OAI-SearchBot\nDisallow: /blog\n", paths);
    expect(state(r, "OAI-SearchBot")).toMatchObject({ state: "partial", pagesBlocked: 1, pagesChecked: 3 });
  });
  it("checks / and de-duplicates paths", () => {
    const r = auditAiAccess("User-agent: GPTBot\nDisallow: /$\n", ["/blog", "/blog"]);
    expect(state(r, "GPTBot")).toMatchObject({ state: "partial", pagesBlocked: 1, pagesChecked: 2 });
  });
  it("handles the robots-only Google-Extended token", () => {
    const r = auditAiAccess("User-agent: Google-Extended\nDisallow: /\n", paths);
    expect(state(r, "Google-Extended").state).toBe("blocked");
  });
});

describe("aiAccessIssues", () => {
  const bots = auditAiAccess("User-agent: GPTBot\nDisallow: /\n\nUser-agent: OAI-SearchBot\nDisallow: /a\n\nUser-agent: ChatGPT-User\nDisallow: /\n", ["/", "/a"]);
  const base: AiAccess = { robots: "found", bots, llms: { state: "present", bytes: 10, hasH1: true } };
  it("warns for blocked or partial search and user-fetch bots only, never for training bots", () => {
    const i = aiAccessIssues(base, "https://a.test");
    expect(i.map((x) => `${x.kind}:${x.severity}:${x.detail}`).sort()).toEqual(["ai_search_bot_blocked:warning:ChatGPT-User", "ai_search_bot_blocked:warning:OAI-SearchBot"]);
    expect(i.every((x) => x.pageUrl === "https://a.test")).toBe(true);
  });
  it("raises llms_txt_missing as info only when llms.txt is missing", () => {
    expect(aiAccessIssues({ ...base, bots: [], llms: { state: "missing" } }, "https://a.test")).toEqual([{ kind: "llms_txt_missing", severity: "info", pageUrl: "https://a.test" }]);
    for (const s of ["blocked", "error", "present"] as const) expect(aiAccessIssues({ ...base, bots: [], llms: { state: s } }, "https://a.test")).toEqual([]);
  });
});

describe("crawlEvidence", () => {
  const access = auditAiAccess("User-agent: GPTBot\nDisallow: /\n\nUser-agent: ClaudeBot\nDisallow: /\n", ["/"]);
  const row = (name: string, day: string, claimed: number, verified: number, path = "/"): CrawlerRow => ({ day, path, kind: "crawler", vendor: "x", name, purpose: "training", claimed, verified });
  it("shows no_log_data when there are no rows, not zero visits", () => {
    expect(crawlEvidence([], access)).toEqual({ noLogData: true, bots: [] });
  });
  it("sums claimed and verified hits, days seen and the last day", () => {
    const e = crawlEvidence([row("GPTBot", "2026-11-01", 3, 1), row("GPTBot", "2026-11-01", 2, 0, "/a"), row("GPTBot", "2026-11-09", 1, 2)], access);
    expect(e.noLogData).toBe(false);
    expect(e.bots.find((b) => b.bot === "GPTBot")).toMatchObject({ claimed: 6, verified: 3, daysSeen: 2, lastDay: "2026-11-09", blockedButCrawling: true });
    expect(e.bots.find((b) => b.bot === "ClaudeBot")).toMatchObject({ claimed: 0, verified: 0, daysSeen: 0, blockedButCrawling: false });
  });
  it("blocked_but_crawling counts verified hits only: claimed hits can be spoofed", () => {
    const e = crawlEvidence([row("GPTBot", "2026-11-01", 50, 0)], access);
    expect(e.bots.find((b) => b.bot === "GPTBot")!.blockedButCrawling).toBe(false);
  });
  it("is false for a bot that robots.txt allows, even with verified hits", () => {
    const open = auditAiAccess("", ["/"]);
    expect(crawlEvidence([row("GPTBot", "2026-11-01", 0, 9)], open).bots.every((b) => !b.blockedButCrawling)).toBe(true);
  });
});

// ---- inside the crawl, on the fake transport ----
type Reply = { status: number; headers?: Record<string, string>; body?: string };
const HTML = { "content-type": "text/html" };
const home = `<html><head><title>${"t".repeat(40)}</title></head><body><h1>H</h1><a href="/blog">b</a></body></html>`;
function run(routes: Record<string, Reply>) {
  const transport: Transport = async ({ url }) => {
    const r = routes[url.pathname];
    if (!r) return { status: 404, headers: HTML, body: "", truncated: false };
    return { status: r.status, headers: r.headers ?? HTML, body: r.body ?? "", truncated: false };
  };
  return crawlSite({ startUrl: "https://a.test/", pageCap: 5, throttleMs: 0 }, { lookup: async () => ["93.184.216.34"], transport, userAgent: "WisentryBot/0.1", sleep: async () => undefined, now: () => new Date("2026-11-17T10:00:00Z") });
}
const text = { "content-type": "text/plain" };
const base: Record<string, Reply> = { "/": { status: 200, body: home }, "/blog": { status: 200, body: home } };

describe("crawlSite AI access", () => {
  it("reads robots.txt per bot over / and every crawled path", async () => {
    const c = await run({ ...base, "/robots.txt": { status: 200, headers: text, body: "User-agent: GPTBot\nDisallow: /blog\n" } });
    expect(c.aiAccess?.robots).toBe("found");
    expect(c.aiAccess?.bots.find((b) => b.bot === "GPTBot")).toMatchObject({ state: "partial", pagesBlocked: 1, pagesChecked: 2 });
    expect(c.aiAccess?.bots.find((b) => b.bot === "ClaudeBot")?.state).toBe("allowed");
  });
  it("treats a 404 robots.txt as everything allowed", async () => {
    const c = await run(base);
    expect(c.aiAccess?.robots).toBe("missing");
    expect(c.aiAccess?.bots.every((b) => b.state === "allowed")).toBe(true);
  });
  it("on a 5xx robots.txt reports unknown and never says allowed", async () => {
    const c = await run({ ...base, "/robots.txt": { status: 503 } });
    expect(c.aiAccess?.robots).toBe("error");
    expect(c.aiAccess?.bots).toEqual([]);
  });
  it("reports llms.txt with bytes and whether it has an H1, accepting text/markdown", async () => {
    const md = { "content-type": "text/markdown; charset=utf-8" };
    const withH1 = await run({ ...base, "/llms.txt": { status: 200, headers: md, body: "# Acme\n\n> Summary\n" } });
    expect(withH1.aiAccess?.llms).toEqual({ state: "present", bytes: 18, hasH1: true });
    const noH1 = await run({ ...base, "/llms.txt": { status: 200, headers: text, body: "just text\n## Docs\n" } });
    expect(noH1.aiAccess?.llms).toMatchObject({ state: "present", hasH1: false });
    const none = await run(base);
    expect(none.aiAccess?.llms).toEqual({ state: "missing" });
    expect(none.issues.some((i) => i.kind === "llms_txt_missing" && i.severity === "info")).toBe(true);
  });
  it("llms.txt is blocked when robots.txt keeps our crawler out, error on a server failure", async () => {
    const blocked = await run({ ...base, "/robots.txt": { status: 200, headers: text, body: "User-agent: WisentryBot\nDisallow: /llms.txt\n" }, "/llms.txt": { status: 200, headers: text, body: "# x" } });
    expect(blocked.aiAccess?.llms).toEqual({ state: "blocked" });
    const err = await run({ ...base, "/llms.txt": { status: 500 } });
    expect(err.aiAccess?.llms).toEqual({ state: "error" });
    expect(err.issues.some((i) => i.kind === "llms_txt_missing")).toBe(false);
  });
  it("raises ai_search_bot_blocked for a blocked search bot", async () => {
    const c = await run({ ...base, "/robots.txt": { status: 200, headers: text, body: "User-agent: PerplexityBot\nDisallow: /\n\nUser-agent: GPTBot\nDisallow: /\n" } });
    const kinds = c.issues.filter((i) => i.kind === "ai_search_bot_blocked").map((i) => i.detail);
    expect(kinds).toEqual(["PerplexityBot"]);
    expect(c.counts.warning).toBeGreaterThanOrEqual(1);
  });
  it("does not widen the page cap: llms.txt and robots.txt are not crawled pages", async () => {
    const c = await run({ ...base, "/llms.txt": { status: 200, headers: text, body: "# x" } });
    expect(c.pages.map((p) => p.url)).toEqual(["https://a.test/", "https://a.test/blog"]);
  });
});
