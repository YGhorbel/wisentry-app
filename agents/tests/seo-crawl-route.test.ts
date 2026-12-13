import { describe, expect, it } from "vitest";
import type { Transport } from "../src/brief/fetch";
import { memoryLeases } from "../src/lease";
import { CONSENT_VERSION, START_ROUTES, createAccessMiddleware } from "../src/projects/access";
import { memoryProjectStore } from "../src/projects/store";
import { createSeoRoutes } from "../src/seo/routes";
import { memGscStore } from "../src/seo/gsc/store";
import { memCrawlStore } from "../src/seo/store";
import { CRAWL_LEASE, runCrawlForProject, type CrawlTriggerResult } from "../src/seo/trigger";

const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };

function ctx(body: unknown, headers: Record<string, string>) {
  const h = new Headers(headers);
  return { req: { header: (n: string) => h.get(n) ?? undefined, url: "http://agents/seo/crawl", json: async () => { if (body === undefined) throw new Error("no body"); return body; } }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
}
function setup(result: CrawlTriggerResult = { status: "ok", runId: "crawl_x", pages: 3, capped: false, blockedByRobots: 0, counts: { error: 0, warning: 1, info: 2 } }) {
  const calls: string[] = [];
  const routes = createSeoRoutes({ gsc: memGscStore(), crawl: memCrawlStore(), internalToken: token, crawlProject: async (projectId) => { calls.push(projectId); return result; } }) as unknown as Route[];
  const post = async (body: unknown, headers: Record<string, string> = good) => {
    const res = await routes.find((r) => r.method === "POST" && r.path === "/seo/crawl")!.handler(ctx(body, headers));
    return { status: res.status, body: (await res.json()) as any };
  };
  return { calls, post, routes };
}

describe("POST /seo/crawl route", () => {
  it("is not registered when no runner is wired", () => {
    const rs = createSeoRoutes({ gsc: memGscStore(), crawl: memCrawlStore(), internalToken: token }) as unknown as Route[];
    expect(rs.some((r) => r.path === "/seo/crawl")).toBe(false);
  });
  it("refuses callers without the token or identity", async () => {
    const { post, calls } = setup();
    expect((await post(undefined, {})).status).toBe(403);
    expect(calls).toEqual([]);
  });
  it("runs for the caller's project only and ignores a URL or project id in the body", async () => {
    const { post, calls } = setup();
    const r = await post({ startUrl: "https://evil.example/", siteUrl: "http://169.254.169.254/", url: "https://evil.example", projectId: "someone-else" });
    expect(r.status).toBe(200);
    expect(calls).toEqual(["dev-project"]);
  });
  it("works with no body at all", async () => {
    const { post, calls } = setup();
    expect((await post(undefined)).status).toBe(200);
    expect(calls).toEqual(["dev-project"]);
  });
  it("maps statuses: busy 409, no site 409, error 502", async () => {
    expect((await setup({ status: "busy" }).post({})).status).toBe(409);
    expect((await setup({ status: "no_site" }).post({})).status).toBe(409);
    expect((await setup({ status: "error", message: "Crawl failed" }).post({})).status).toBe(502);
  });
});

describe("consent gate", () => {
  it("POST /seo/crawl is a start route, blocked with 403 until the terms are accepted", async () => {
    expect(START_ROUTES.some((r) => r.method === "POST" && r.path.test("/seo/crawl"))).toBe(true);
    const store = memoryProjectStore();
    const mw = createAccessMiddleware({ store, internalToken: token, autoCreate: true, studio: false });
    const go = async () => {
      const h = new Headers(good);
      let reached = false;
      const res = await mw({ req: { url: "http://agents/seo/crawl", method: "POST", header: (n) => h.get(n) ?? undefined }, json: (b, s = 200) => Response.json(b, { status: s }) }, async () => { reached = true; });
      return { reached, status: res?.status };
    };
    expect(await go()).toEqual({ reached: false, status: 403 });
    await store.grantConsent("dev-user", "privacy", CONSENT_VERSION, new Date());
    expect((await go()).reached).toBe(true);
  });
});

describe("runCrawlForProject", () => {
  const HTML = { "content-type": "text/html" };
  const page = `<html><head><title>${"t".repeat(40)}</title></head><body><h1>Secret page text</h1><a href="/a">x</a></body></html>`;
  function deps(opts: { site?: string | null; gate?: Promise<void>; fail?: boolean; links?: number; setting?: () => Promise<number | null | undefined> } = {}) {
    const hits: string[] = [];
    const transport: Transport = async ({ url }) => {
      hits.push(url.origin + url.pathname);
      if (opts.fail) throw new Error("boom https://example.com/secret");
      if (opts.gate) await opts.gate;
      if (url.pathname === "/robots.txt") return { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nAllow: /", truncated: false };
      if (url.pathname === "/" || url.pathname === "/a") return { status: 200, headers: HTML, body: opts.links ? manyLinks(opts.links) : page, truncated: false };
      if (opts.links && /^\/p\d+$/.test(url.pathname)) return { status: 200, headers: HTML, body: page, truncated: false };
      return { status: 404, headers: HTML, body: "", truncated: false };
    };
    const store = memCrawlStore();
    const leases = memoryLeases();
    const site = opts.site === undefined ? "https://example.com/" : opts.site;
    return { hits, store, leases, d: { store, leases, siteUrl: async () => site ?? undefined, crawl: { lookup: async () => ["93.184.216.34"], transport, userAgent: "WisentryBot/0.1", sleep: async () => {} }, pageCap: 10, throttleMs: 0, ...(opts.setting ? { pageCapSetting: opts.setting } : {}) } };
  }
  const manyLinks = (n: number) => `<html><head><title>${"t".repeat(40)}</title></head><body><h1>x</h1>${Array.from({ length: n }, (_, i) => `<a href="/p${i}">x</a>`).join("")}</body></html>`;

  it("crawls the project's own site and returns counts only, no URL or page text", async () => {
    const { d, store, hits } = deps();
    const r = await runCrawlForProject(d, "p1");
    expect(r.status).toBe("ok");
    expect(hits.every((h) => h.startsWith("https://example.com"))).toBe(true);
    expect((await store.latest("p1"))?.crawl.pages).toHaveLength(2);
    const text = JSON.stringify(r);
    expect(text).not.toContain("Secret page text");
    expect(text).not.toContain("example.com");
    expect(text).not.toContain("/a");
  });
  it("rejects a second concurrent crawl of the same project, and lets another project run", async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    const { d } = deps({ gate });
    const first = runCrawlForProject(d, "p1");
    await new Promise((r) => setTimeout(r, 10));
    expect(await runCrawlForProject(d, "p1")).toEqual({ status: "busy" });
    const other = runCrawlForProject(d, "p2");
    open();
    expect((await first).status).toBe("ok");
    expect((await other).status).toBe("ok");
  });
  it("releases the lease after a run, so the next one goes ahead", async () => {
    const { d } = deps();
    expect((await runCrawlForProject(d, "p1")).status).toBe("ok");
    expect((await runCrawlForProject(d, "p1")).status).toBe("ok");
  });
  it("releases the lease when the crawl fails, and the error holds no URL", async () => {
    const { d, leases } = deps({ fail: true });
    const r = await runCrawlForProject(d, "p1");
    expect(JSON.stringify(r)).not.toContain("example.com");
    expect(await leases.acquire("p1", CRAWL_LEASE, "next", 1000)).toBe(true);
  });
  it("reports no_site, with no request and no lease left, when the project has none", async () => {
    const { d, hits, leases } = deps({ site: null });
    expect(await runCrawlForProject(d, "p1")).toEqual({ status: "no_site" });
    expect(hits).toEqual([]);
    expect(await leases.acquire("p1", CRAWL_LEASE, "next", 1000)).toBe(true);
  });
  it("keeps the wired page cap when the project has no crawl cap setting", async () => {
    const { d, store } = deps({ links: 30, setting: async () => null });
    expect(await runCrawlForProject(d, "p1")).toMatchObject({ status: "ok", pages: 10, capped: true });
    expect((await store.latest("p1"))?.crawl.pageCap).toBe(10);
  });
  it("uses the project's smaller crawl cap setting", async () => {
    const { d, store } = deps({ links: 30, setting: async () => 4 });
    expect(await runCrawlForProject(d, "p1")).toMatchObject({ status: "ok", pages: 4, capped: true });
    expect((await store.latest("p1"))?.crawl.pageCap).toBe(4);
  });
  it("never crawls more than the wired cap, whatever the setting says", async () => {
    const { d, store } = deps({ links: 30, setting: async () => 150 });
    expect(await runCrawlForProject(d, "p1")).toMatchObject({ status: "ok", pages: 10 });
    expect((await store.latest("p1"))?.crawl.pageCap).toBe(10);
  });
  it("crawls nothing and holds no lease when the setting cannot be read", async () => {
    const { d, hits, leases } = deps({ setting: async () => { throw new Error("db down https://example.com/secret"); } });
    const r = await runCrawlForProject(d, "p1");
    expect(r.status).toBe("error");
    expect(JSON.stringify(r)).not.toContain("example.com");
    expect(hits).toEqual([]);
    expect(await leases.acquire("p1", CRAWL_LEASE, "next", 1000)).toBe(true);
  });
  it("refuses a stored site that is not http(s)", async () => {
    const { d, hits } = deps({ site: "file:///etc/passwd" });
    expect((await runCrawlForProject(d, "p1")).status).toBe("no_site");
    expect(hits).toEqual([]);
  });
});
