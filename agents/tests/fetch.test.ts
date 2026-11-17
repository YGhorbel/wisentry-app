import { describe, expect, it } from "vitest";
import { fetchPage, type FetchDeps, type Transport } from "../src/brief/fetch";

type Reply = { status: number; headers?: Record<string, string>; body?: string; truncated?: boolean };
function deps(routes: Record<string, Reply | (() => Promise<Reply>)>, lookups: Record<string, string[]> = {}): FetchDeps & { calls: string[] } {
  const calls: string[] = [];
  const transport: Transport = async ({ url, ip }) => {
    calls.push(`${url.host}${url.pathname}@${ip}`);
    const r = routes[url.host + url.pathname];
    const reply = typeof r === "function" ? await r() : r;
    if (!reply) return { status: 404, headers: {}, body: "", truncated: false };
    return { status: reply.status, headers: reply.headers ?? { "content-type": "text/html; charset=utf-8" }, body: reply.body ?? "", truncated: reply.truncated ?? false };
  };
  return {
    calls, transport, userAgent: "WisentryBot/0.1", timeoutMs: 500,
    lookup: async (host) => lookups[host] ?? ["93.184.216.34"],
  };
}
const html = { status: 200, body: "<html><body>hi</body></html>" };

describe("fetchPage", () => {
  it("fetches a public page and checks robots first", async () => {
    const d = deps({ "example.com/": html, "example.com/robots.txt": { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nAllow: /" } });
    const r = await fetchPage("https://example.com/", d);
    expect(r).toMatchObject({ ok: true, status: 200, finalUrl: "https://example.com/" });
    expect(d.calls[0]).toContain("/robots.txt");
  });
  it("passes the X-Robots-Tag header of the final response through, and nothing when it is absent", async () => {
    const tagged = deps({ "example.com/": { status: 200, headers: { "content-type": "text/html", "x-robots-tag": "noindex" }, body: "<html></html>" } });
    expect(await fetchPage("https://example.com/", tagged)).toMatchObject({ ok: true, xRobotsTag: "noindex" });
    const plain = await fetchPage("https://example.com/", deps({ "example.com/": html }));
    expect(plain).not.toHaveProperty("xRobotsTag");
  });
  it("respects robots disallow", async () => {
    const d = deps({ "example.com/robots.txt": { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nDisallow: /" }, "example.com/": html });
    expect(await fetchPage("https://example.com/", d)).toEqual({ ok: false, reason: "robots_disallowed" });
    expect(d.calls.some((c) => c.startsWith("example.com/@"))).toBe(false);
  });
  it.each([
    ["ftp://example.com/", "invalid_url"], ["file:///etc/passwd", "invalid_url"], ["javascript:alert(1)", "invalid_url"], ["not a url", "invalid_url"],
    ["https://user:pw@example.com/", "invalid_url"], ["https://example.com:8080/", "invalid_url"],
  ])("rejects %s", async (u, reason) => expect(await fetchPage(u, deps({}))).toEqual({ ok: false, reason }));
  it("blocks IP literals and hosts that resolve to private addresses", async () => {
    expect(await fetchPage("http://169.254.169.254/latest/meta-data", deps({}))).toEqual({ ok: false, reason: "blocked_address" });
    expect(await fetchPage("http://[::1]/", deps({}))).toEqual({ ok: false, reason: "blocked_address" });
    expect(await fetchPage("http://[::ffff:169.254.169.254]/", deps({}))).toEqual({ ok: false, reason: "blocked_address" });
    expect(await fetchPage("http://[64:ff9b::a9fe:a9fe]/", deps({}))).toEqual({ ok: false, reason: "blocked_address" });
    expect(await fetchPage("http://2130706433/", deps({}))).toEqual({ ok: false, reason: "blocked_address" }); // decimal 127.0.0.1
    expect(await fetchPage("https://evil.test/", deps({}, { "evil.test": ["10.0.0.7"] }))).toEqual({ ok: false, reason: "blocked_address" });
    expect(await fetchPage("https://mixed.test/", deps({}, { "mixed.test": ["93.184.216.34", "127.0.0.1"] }))).toEqual({ ok: false, reason: "blocked_address" });
  });
  it("re-checks every redirect hop (redirect to metadata IP is blocked)", async () => {
    const d = deps({ "example.com/": { status: 302, headers: { location: "http://169.254.169.254/" } } });
    expect(await fetchPage("https://example.com/", d)).toEqual({ ok: false, reason: "blocked_address" });
  });
  it("follows a safe redirect and reports the final URL", async () => {
    const d = deps({ "example.com/": { status: 301, headers: { location: "https://www.example.com/home" } }, "www.example.com/home": html });
    expect(await fetchPage("https://example.com/", d)).toMatchObject({ ok: true, finalUrl: "https://www.example.com/home" });
  });
  it("stops after 3 redirects", async () => {
    const d = deps({ "example.com/": { status: 302, headers: { location: "https://example.com/" } } });
    expect(await fetchPage("https://example.com/", d)).toEqual({ ok: false, reason: "too_many_redirects" });
  });
  it("rejects oversize bodies and non-HTML content", async () => {
    expect(await fetchPage("https://example.com/", deps({ "example.com/": { status: 200, body: "x", truncated: true } }))).toEqual({ ok: false, reason: "too_large" });
    expect(await fetchPage("https://example.com/", deps({ "example.com/": { status: 200, headers: { "content-type": "application/pdf" }, body: "%PDF" } }))).toEqual({ ok: false, reason: "bad_content_type" });
  });
  it("reports http errors with the status", async () => {
    expect(await fetchPage("https://example.com/", deps({ "example.com/": { status: 503 } }))).toEqual({ ok: false, reason: "http_error", status: 503 });
    expect(await fetchPage("https://example.com/", deps({ "example.com/": { status: 403 } }))).toEqual({ ok: false, reason: "http_error", status: 403 });
  });
  it("times out instead of hanging", async () => {
    const d = deps({ "example.com/": () => new Promise(() => {}) });
    d.timeoutMs = 80;
    expect(await fetchPage("https://example.com/", d)).toEqual({ ok: false, reason: "timeout" });
  });
  it("maps transport and DNS errors to typed reasons, never throws", async () => {
    const d = deps({}); d.transport = async () => { throw new Error("ECONNRESET with secret detail"); };
    expect(await fetchPage("https://example.com/", d)).toEqual({ ok: false, reason: "network_error" });
    const e = deps({}); e.lookup = async () => { throw new Error("ENOTFOUND"); };
    expect(await fetchPage("https://example.com/", e)).toEqual({ ok: false, reason: "dns_error" });
  });
  it("connects to the vetted IP it resolved (pinning)", async () => {
    const d = deps({ "example.com/": html }, { "example.com": ["93.184.216.34"] });
    await fetchPage("https://example.com/", d);
    expect(d.calls.every((c) => c.endsWith("@93.184.216.34"))).toBe(true);
  });
});
