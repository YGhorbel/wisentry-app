import { describe, expect, it } from "vitest";
import type { GscRunResult } from "../src/seo/gsc/run";
import { memGscStore } from "../src/seo/gsc/store";
import { DEFAULT_GSC_SITE } from "../src/seo/gsc/auth";
import { createSeoRoutes } from "../src/seo/routes";
import { memCrawlStore } from "../src/seo/store";

const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };

function ctx(body: unknown, headers: Record<string, string>) {
  const h = new Headers(headers);
  return { req: { header: (n: string) => h.get(n) ?? undefined, url: "http://agents/seo/gsc/pull", json: async () => { if (body === undefined) throw new Error("no body"); return body; } }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
}
function setup(result: GscRunResult = { status: "not_configured", reason: "GSC_KEY_FILE is not set" }, allowedSiteUrl?: string, extra: { production?: boolean; projectProperty?: (p: string) => Promise<string | undefined> } = {}) {
  const calls: unknown[] = [];
  const routes = createSeoRoutes({ gsc: memGscStore(), crawl: memCrawlStore(), internalToken: token, allowedSiteUrl, ...extra, pullGsc: async (i) => { calls.push(i); return result; } }) as unknown as Route[];
  const post = async (body: unknown, headers: Record<string, string> = good) => {
    const res = await routes.find((r) => r.method === "POST" && r.path === "/seo/gsc/pull")!.handler(ctx(body, headers));
    return { status: res.status, body: (await res.json()) as any };
  };
  return { calls, post, routes };
}

describe("POST /seo/gsc/pull", () => {
  it("is not registered when no runner is wired", () => {
    const rs = createSeoRoutes({ gsc: memGscStore(), crawl: memCrawlStore(), internalToken: token }) as unknown as Route[];
    expect(rs.some((r) => r.path === "/seo/gsc/pull")).toBe(false);
  });
  it("refuses callers without the token or identity", async () => {
    const { post, calls } = setup();
    expect((await post({ siteUrl: "sc-domain:wisentry.us" }, {})).status).toBe(403);
    expect(calls).toEqual([]);
  });
  it("rejects a missing or malformed body", async () => {
    const { post, calls } = setup();
    expect((await post(undefined)).status).toBe(400);
    expect((await post({ siteUrl: "nope" })).status).toBe(400);
    expect((await post({ siteUrl: "sc-domain:wisentry.us", days: 9999 })).status).toBe(400);
    expect(calls).toEqual([]);
  });
  it("runs for the caller's own project only, ignoring any project id in the body", async () => {
    const { post, calls } = setup();
    const r = await post({ siteUrl: "sc-domain:wisentry.us", projectId: "someone-else" });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: "not_configured", reason: "GSC_KEY_FILE is not set" });
    expect(calls).toEqual([{ projectId: "dev-project", siteUrl: "sc-domain:wisentry.us", days: 28 }]);
  });
  it("only the server-configured property is allowed: any other is 403 with a fixed error, before any run", async () => {
    const { post, calls } = setup();
    for (const siteUrl of ["sc-domain:a.example", "https://wisentry.us/", "sc-domain:wisentry.us.evil.example"]) {
      const r = await post({ siteUrl });
      expect(r).toEqual({ status: 403, body: { error: "Property not allowed" } });
    }
    expect(calls).toEqual([]);
  });
  it("the allowed property defaults to sc-domain:wisentry.us and is configurable", async () => {
    expect(DEFAULT_GSC_SITE).toBe("sc-domain:wisentry.us");
    const { post, calls } = setup();
    expect((await post({ siteUrl: DEFAULT_GSC_SITE })).status).toBe(200);
    expect(calls).toHaveLength(1);
    const cfg = setup(undefined, "sc-domain:b.example");
    expect((await cfg.post({ siteUrl: "sc-domain:b.example" })).status).toBe(200);
    expect((await cfg.post({ siteUrl: DEFAULT_GSC_SITE })).status).toBe(403);
  });
  it("maps busy to 409 and error to 502 without a body from Google", async () => {
    expect((await setup({ status: "busy" }).post({ siteUrl: "sc-domain:wisentry.us" })).status).toBe(409);
    const e = await setup({ status: "error", message: "Search Console request failed (status 500)" }).post({ siteUrl: "sc-domain:wisentry.us" });
    expect(e.status).toBe(502);
  });
  it("passes through the refresh counts of an ok pull, status unchanged, counts only", async () => {
    const ok: GscRunResult & { refresh?: unknown } = { status: "ok", id: "g1", queries: 2, pages: 0, sitemaps: 0, inspections: 0, inspectionErrors: 0, refresh: { match: "ok", matched: 1, unmatched: 1, candidates: "off" } };
    const r = await setup(ok).post({ siteUrl: "sc-domain:wisentry.us" });
    expect(r.status).toBe(200);
    expect(r.body.refresh).toEqual({ match: "ok", matched: 1, unmatched: 1, candidates: "off" });
    expect(JSON.stringify(r.body)).not.toMatch(/best crm|invoice tool/);
  });
  it("in production a project with no stored property gets 403 property_not_set, never the wisentry.us fallback", async () => {
    const { post, calls } = setup(undefined, undefined, { production: true, projectProperty: async () => undefined });
    expect(await post({ siteUrl: DEFAULT_GSC_SITE })).toEqual({ status: 403, body: { error: "property_not_set" } });
    expect(calls).toEqual([]);
  });
  it("in production only the project's own property is accepted", async () => {
    const { post, calls } = setup(undefined, undefined, { production: true, projectProperty: async () => "sc-domain:own.example" });
    expect((await post({ siteUrl: DEFAULT_GSC_SITE })).status).toBe(403);
    expect((await post({ siteUrl: "sc-domain:own.example" })).status).toBe(200);
    expect(calls).toHaveLength(1);
  });
  it("in production with no projectProperty wired nothing falls back either", async () => {
    expect((await setup(undefined, undefined, { production: true }).post({ siteUrl: DEFAULT_GSC_SITE })).status).toBe(403);
  });
  it("in dev the fallback still works when the project has no property", async () => {
    expect((await setup(undefined, undefined, { projectProperty: async () => undefined }).post({ siteUrl: DEFAULT_GSC_SITE })).status).toBe(200);
  });
  it("a property the service account cannot see is 422, not 403", async () => {
    expect((await setup({ status: "property_not_accessible" }).post({ siteUrl: DEFAULT_GSC_SITE })).status).toBe(422);
  });
});
