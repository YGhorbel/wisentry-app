import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONSENT_VERSION, createAccessMiddleware } from "../src/projects/access";
import { createProjectSiteRoutes } from "../src/projects/site-routes";
import { createProjectSiteService } from "../src/projects/site";
import { memoryProjectStore } from "../src/projects/store";
import type { GscTransport } from "../src/seo/gsc/auth";
import { memoryLeases } from "../src/lease";
import { runGscPull } from "../src/seo/gsc/run";
import { memGscStore } from "../src/seo/gsc/store";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const configured = { configured: true as const, key: { clientEmail: "svc@p.iam.gserviceaccount.com", privateKey: pem, tokenUri: "https://oauth2.googleapis.com/token" } };
const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": "proj-a" };
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };

const transportFor = (sites: string[], failStatus?: number): GscTransport => async (r) => {
  if (failStatus) return { status: failStatus, body: "SECRET GOOGLE TEXT" };
  if (r.url.includes("oauth2")) return { status: 200, body: JSON.stringify({ access_token: "tok" }) };
  if (r.url === "https://www.googleapis.com/webmasters/v3/sites") return { status: 200, body: JSON.stringify({ siteEntry: sites.map((siteUrl) => ({ siteUrl, permissionLevel: "siteOwner" })) }) };
  if (r.url.endsWith("/searchAnalytics/query")) return { status: 200, body: JSON.stringify({ rows: [] }) };
  if (r.url.endsWith("/sitemaps")) return { status: 200, body: JSON.stringify({ sitemap: [] }) };
  return { status: 404, body: "{}" };
};

async function setup(opts: { config?: Parameters<typeof createProjectSiteService>[0]["config"]; sites?: string[]; failStatus?: number; brief?: string } = {}) {
  const store = memoryProjectStore();
  await store.claim("proj-a", "alice");
  await store.claim("proj-b", "bob");
  const transport = transportFor(opts.sites ?? ["sc-domain:a.example"], opts.failStatus);
  const service = createProjectSiteService({ store, latestBriefUrl: async () => opts.brief, config: opts.config ?? configured, transport });
  const routes = createProjectSiteRoutes({ service, internalToken: token }) as unknown as Route[];
  const call = async (method: "GET" | "PUT", body?: unknown, headers: Record<string, string> = good) => {
    const h = new Headers(headers);
    const c = { req: { header: (n: string) => h.get(n) ?? undefined, url: "http://agents/projects/site", json: async () => { if (body === undefined) throw new Error("none"); return body; } }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
    const res = await routes.find((r) => r.method === method && r.path === "/projects/site")!.handler(c);
    return { status: res.status, body: (await res.json()) as any };
  };
  return { store, service, transport, call, routes };
}

afterEach(() => vi.restoreAllMocks());

describe("GET /projects/site", () => {
  it("refuses callers without identity", async () => {
    expect((await (await setup()).call("GET", undefined, {})).status).toBe(403);
  });
  it("says none when neither a stored url nor a Brief url exists", async () => {
    expect((await (await setup()).call("GET"))).toEqual({ status: 200, body: { siteUrlSource: "none" } });
  });
  it("says brief when only the latest Brief has a url", async () => {
    expect((await (await setup({ brief: "https://brief.example/" })).call("GET")).body).toEqual({ siteUrl: "https://brief.example/", siteUrlSource: "brief" });
  });
});

describe("PUT /projects/site", () => {
  it("refuses callers without identity", async () => {
    expect((await (await setup()).call("PUT", { siteUrl: "https://a.example/" }, {})).status).toBe(403);
  });
  it("sets the url and an accessible property, then GET returns them", async () => {
    const s = await setup({ brief: "https://brief.example/" });
    const r = await s.call("PUT", { siteUrl: "https://a.example/", gscProperty: "sc-domain:a.example" });
    expect(r).toEqual({ status: 200, body: { siteUrl: "https://a.example/", siteUrlSource: "stored", gscProperty: "sc-domain:a.example" } });
    expect((await s.call("GET")).body).toEqual(r.body);
  });
  it("null clears each value and a missing key leaves it alone", async () => {
    const s = await setup({ brief: "https://brief.example/" });
    await s.call("PUT", { siteUrl: "https://a.example/", gscProperty: "sc-domain:a.example" });
    expect((await s.call("PUT", { siteUrl: null })).body).toEqual({ siteUrl: "https://brief.example/", siteUrlSource: "brief", gscProperty: "sc-domain:a.example" });
    expect((await s.call("PUT", { gscProperty: null })).body).toEqual({ siteUrl: "https://brief.example/", siteUrlSource: "brief" });
  });
  it.each([
    ["a bad url", { siteUrl: "nope" }], ["ftp", { siteUrl: "ftp://a.example/" }], ["javascript", { siteUrl: "javascript:alert(1)" }],
    ["a long url", { siteUrl: `https://a.example/${"x".repeat(2000)}` }], ["a long property", { gscProperty: `sc-domain:${"a".repeat(300)}` }],
    ["a bad property", { gscProperty: "not a property" }], ["unknown keys", { siteUrl: "https://a.example/", projectId: "proj-b" }], ["an empty body", {}], ["a non-object", "x"],
  ])("rejects %s with 400 invalid_request", async (_n, body) => {
    const s = await setup();
    expect(await s.call("PUT", body)).toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await s.store.site("proj-a")).toEqual({});
  });
  it("rejects a missing body with 400", async () => {
    expect((await (await setup()).call("PUT")).status).toBe(400);
  });
  it("422 gsc_not_configured when Search Console is not set up", async () => {
    const s = await setup({ config: { configured: false, reason: "GSC_KEY_FILE is not set" } });
    expect(await s.call("PUT", { gscProperty: "sc-domain:a.example" })).toEqual({ status: 422, body: { error: "gsc_not_configured" } });
  });
  it("422 gsc_property_not_accessible for a property the service account cannot see", async () => {
    const s = await setup();
    expect(await s.call("PUT", { gscProperty: "sc-domain:other.example" })).toEqual({ status: 422, body: { error: "gsc_property_not_accessible" } });
    expect((await s.store.site("proj-a")).gscProperty).toBeUndefined();
  });
  it("502 upstream_error on a Google failure, with no Google text", async () => {
    const r = await (await setup({ failStatus: 500 })).call("PUT", { gscProperty: "sc-domain:a.example" });
    expect(r).toEqual({ status: 502, body: { error: "upstream_error" } });
    expect(JSON.stringify(r.body)).not.toContain("SECRET");
  });
  it("404 for an unknown project and 503 for anything else", async () => {
    const s = await setup();
    expect((await s.call("PUT", { siteUrl: "https://a.example/" }, { ...good, "x-wisentry-project": "proj-zzz" })).status).toBe(404);
    vi.spyOn(s.service, "setSiteUrl").mockRejectedValue(new Error("db down"));
    expect((await s.call("PUT", { siteUrl: "https://a.example/" })).status).toBe(503);
  });
  it("logs carry no url or property", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await setup({ failStatus: 500 });
    await s.call("PUT", { siteUrl: "https://secret-site.example/", gscProperty: "sc-domain:secret-site.example" });
    const s2 = await setup();
    vi.spyOn(s2.service, "setSiteUrl").mockRejectedValue(new Error("boom"));
    await s2.call("PUT", { siteUrl: "https://secret-site.example/" });
    expect(JSON.stringify([err.mock.calls, log.mock.calls, warn.mock.calls])).not.toContain("secret-site");
  });
  it("a scheduled pull with no siteUrl then uses the stored property", async () => {
    const s = await setup();
    await s.call("PUT", { gscProperty: "sc-domain:a.example" });
    const out = await runGscPull({ config: configured, transport: s.transport, store: memGscStore(), leases: memoryLeases(), projectProperty: (p) => s.store.site(p).then((x) => x.gscProperty) }, { projectId: "proj-a" });
    expect(out.status).toBe("ok");
  });
});

describe("access", () => {
  const mw = (store = memoryProjectStore()) => createAccessMiddleware({ store, internalToken: token, autoCreate: false, studio: false });
  async function through(m: ReturnType<typeof mw>, method: string, user: string) {
    const h = new Headers({ authorization: `Bearer ${token}`, "x-wisentry-user": user, "x-wisentry-project": "proj-a" });
    let reached = false;
    const res = await m({ req: { url: "http://agents/projects/site", method, header: (n) => h.get(n) ?? undefined }, json: (b, s = 200) => Response.json(b, { status: s }) }, async () => { reached = true; });
    return { reached, status: res?.status, body: res ? await res.json() : undefined };
  }
  it("another user's project is 404, PUT needs consent, GET does not", async () => {
    const store = memoryProjectStore();
    await store.claim("proj-a", "alice");
    const m = mw(store);
    expect(await through(m, "GET", "bob")).toMatchObject({ reached: false, status: 404 });
    expect(await through(m, "PUT", "alice")).toMatchObject({ reached: false, status: 403, body: { error: "consent_required" } });
    expect((await through(m, "GET", "alice")).reached).toBe(true);
    await store.grantConsent("alice", "privacy", CONSENT_VERSION, new Date());
    expect((await through(m, "PUT", "alice")).reached).toBe(true);
  });
});
