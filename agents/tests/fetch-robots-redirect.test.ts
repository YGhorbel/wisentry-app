// RFC 9309 section 2.3.1.2: robots.txt redirects are followed (up to 5 hops). Fakes only, no network.
import { describe, expect, it } from "vitest";
import { fetchPage, type Transport } from "../src/brief/fetch";
import { crawlSite } from "../src/seo/crawl";

type Reply = { status: number; headers?: Record<string, string>; body?: string };
const TEXT = { "content-type": "text/plain" };
const HTML = { "content-type": "text/html" };

function fake(routes: Record<string, Reply>, privateHosts: string[] = []) {
  const hits: string[] = [];
  const transport: Transport = async ({ url }) => {
    hits.push(url.host + url.pathname);
    const r = routes[url.host + url.pathname];
    if (!r) return { status: 404, headers: HTML, body: "", truncated: false };
    return { status: r.status, headers: r.headers ?? HTML, body: r.body ?? "", truncated: false };
  };
  const deps = { lookup: async (h: string) => (privateHosts.includes(h) ? ["10.0.0.5"] : ["93.184.216.34"]), transport, userAgent: "WisentryBot/0.1" };
  return { hits, deps };
}
const moved = (to: string): Reply => ({ status: 301, headers: { location: to } });
const page: Reply = { status: 200, body: "<html><title>x</title></html>" };

describe("fetchPage robots.txt redirects", () => {
  it("obeys the rules a redirected robots.txt reaches", async () => {
    const f = fake({
      "example.com/robots.txt": moved("https://example.com/real-robots.txt"),
      "example.com/real-robots.txt": { status: 200, headers: TEXT, body: "User-agent: *\nDisallow: /private" },
      "example.com/private": page,
    });
    expect(await fetchPage("https://example.com/private", f.deps)).toEqual({ ok: false, reason: "robots_disallowed" });
    expect(f.hits).not.toContain("example.com/private");
  });

  it("applies rules reached on another host to the original host", async () => {
    const f = fake({
      "example.com/robots.txt": moved("https://www.example.com/robots.txt"),
      "www.example.com/robots.txt": { status: 200, headers: TEXT, body: "User-agent: *\nDisallow: /private" },
      "example.com/private": page,
      "example.com/open": page,
    });
    expect(await fetchPage("https://example.com/private", f.deps)).toMatchObject({ ok: false, reason: "robots_disallowed" });
    expect(await fetchPage("https://example.com/open", f.deps)).toMatchObject({ ok: true });
  });

  it("allows the page when the redirected rules allow it", async () => {
    const f = fake({
      "example.com/robots.txt": moved("/r2"),
      "example.com/r2": { status: 200, headers: TEXT, body: "User-agent: *\nDisallow: /private" },
      "example.com/open": page,
    });
    expect(await fetchPage("https://example.com/open", f.deps)).toMatchObject({ ok: true });
  });

  it("follows exactly 5 hops, and 6 hops means unavailable: the page is fetched like after a 404", async () => {
    const chain = (n: number) => {
      const routes: Record<string, Reply> = { "example.com/open": page };
      for (let i = 0; i < n; i++) routes[`example.com/${i === 0 ? "robots.txt" : "h" + i}`] = moved(`/h${i + 1}`);
      routes[`example.com/h${n}`] = { status: 200, headers: TEXT, body: "User-agent: *\nDisallow: /" };
      return fake(routes);
    };
    expect(await fetchPage("https://example.com/open", chain(5).deps)).toMatchObject({ ok: false, reason: "robots_disallowed" });
    const six = chain(6);
    expect(await fetchPage("https://example.com/open", six.deps)).toMatchObject({ ok: true });
    expect(six.hits).not.toContain("example.com/h6");
  });

  it("stops a redirect loop as unavailable", async () => {
    const f = fake({ "example.com/robots.txt": moved("/robots.txt"), "example.com/open": page });
    expect(await fetchPage("https://example.com/open", f.deps)).toMatchObject({ ok: true });
  });

  it("sends every hop through the address guard", async () => {
    const f = fake({ "example.com/robots.txt": moved("http://internal.test/robots.txt"), "example.com/open": page }, ["internal.test"]);
    expect(await fetchPage("https://example.com/open", f.deps)).toEqual({ ok: false, reason: "blocked_address" });
    expect(f.hits).not.toContain("internal.test/robots.txt");
  });

  it("a redirected robots.txt that ends in a 5xx is unreadable", async () => {
    const f = fake({ "example.com/robots.txt": moved("/r2"), "example.com/r2": { status: 503 }, "example.com/open": page });
    expect(await fetchPage("https://example.com/open", f.deps)).toEqual({ ok: false, reason: "robots_unreachable" });
  });

  it("a redirected robots.txt that ends in a 404 means no rules", async () => {
    const f = fake({ "example.com/robots.txt": moved("/gone"), "example.com/open": page });
    expect(await fetchPage("https://example.com/open", f.deps)).toMatchObject({ ok: true });
  });
});

describe("crawlSite with a redirected robots.txt", () => {
  const run = (f: ReturnType<typeof fake>) => crawlSite({ startUrl: "https://example.com/", throttleMs: 0 }, { ...f.deps, sleep: async () => {}, now: () => new Date("2026-11-18T10:00:00Z") });
  it("reads the rules and the AI bot access from the redirect target", async () => {
    const f = fake({
      "example.com/robots.txt": moved("https://www.example.com/robots.txt"),
      "www.example.com/robots.txt": { status: 200, headers: TEXT, body: "User-agent: GPTBot\nDisallow: /\n" },
      "example.com/": page,
    });
    const r = await run(f);
    expect(r.robotsFound).toBe(true);
    expect(r.aiAccess!.robots).toBe("found");
    expect(r.aiAccess!.bots.find((b) => b.bot === "GPTBot")?.state).toBe("blocked");
  });
  it("more than 5 hops is missing, not an error", async () => {
    const routes: Record<string, Reply> = { "example.com/": page };
    for (let i = 0; i < 7; i++) routes[`example.com/${i === 0 ? "robots.txt" : "h" + i}`] = moved(`/h${i + 1}`);
    const r = await run(fake(routes));
    expect(r.robotsFound).toBe(false);
    expect(r.aiAccess!.robots).toBe("missing");
    expect(r.issues.some((i) => i.kind === "robots_txt_unreachable")).toBe(false);
  });
});
