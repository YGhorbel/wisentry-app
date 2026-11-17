import { describe, expect, it } from "vitest";
import type { Transport } from "../src/brief/fetch";
import { parseCrawlArgs, runCrawl } from "../src/seo/run";
import { memCrawlStore } from "../src/seo/store";

const HTML = { "content-type": "text/html" };
const body = (links: string[]) => `<html><head><title>${"t".repeat(40)}</title></head><body><h1>H</h1>${links.map((l) => `<a href="${l}">x</a>`).join("")}</body></html>`;

function fakeDeps() {
  const hits: string[] = [];
  const transport: Transport = async ({ url }) => {
    hits.push(url.pathname);
    if (url.pathname === "/robots.txt") return { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nAllow: /", truncated: false };
    if (url.pathname === "/") return { status: 200, headers: HTML, body: body(["/a", "/b"]), truncated: false };
    if (url.pathname === "/a" || url.pathname === "/b") return { status: 200, headers: HTML, body: body([]), truncated: false };
    return { status: 404, headers: HTML, body: "", truncated: false };
  };
  return { hits, deps: { lookup: async () => ["93.184.216.34"], transport, userAgent: "WisentryBot/0.1", sleep: async () => {} } };
}

describe("runCrawl", () => {
  it("crawls, saves under the project and reports counts only", async () => {
    const store = memCrawlStore();
    const { deps, hits } = fakeDeps();
    const out = await runCrawl({ store, deps, projectId: "p1", startUrl: "https://example.com/", pageCap: 10, throttleMs: 0 });
    expect(out.pages).toBe(3);
    expect(out.runId).toMatch(/^crawl_/);
    expect((await store.latest("p1"))?.crawl.pages).toHaveLength(3);
    expect(await store.latest("other")).toBeUndefined();
    expect(hits.filter((p) => p === "/robots.txt")).toHaveLength(1); // opt-in robots cache is wired
    expect(JSON.stringify(out)).not.toContain("example.com/a");
  });

  it("rejects an invalid start url before any request", async () => {
    const { deps, hits } = fakeDeps();
    await expect(runCrawl({ store: memCrawlStore(), deps, projectId: "p1", startUrl: "ftp://x", pageCap: 5, throttleMs: 0 })).rejects.toThrow();
    expect(hits).toHaveLength(0);
  });
});

describe("parseCrawlArgs", () => {
  it("needs project and site, with defaults", () => {
    expect(parseCrawlArgs(["--project", "p1", "--site", "https://wisentry.us/"])).toEqual({ projectId: "p1", startUrl: "https://wisentry.us/", pageCap: 50, throttleMs: 500 });
    expect(parseCrawlArgs(["--project", "p1", "--site", "https://a.com", "--cap", "5", "--throttle-ms", "0"])).toMatchObject({ pageCap: 5, throttleMs: 0 });
  });
  it("returns undefined on bad input", () => {
    expect(parseCrawlArgs([])).toBeUndefined();
    expect(parseCrawlArgs(["--project", "p1", "--site", "nope"])).toBeUndefined();
    expect(parseCrawlArgs(["--project", "p1", "--site", "https://a.com", "--cap", "0"])).toBeUndefined();
  });
});
