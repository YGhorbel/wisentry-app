import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { GscTransport } from "../src/seo/gsc/auth";
import { pullGsc, dateRange } from "../src/seo/gsc/pull";
import { memGscStore, GSC_PULL_ID_RE } from "../src/seo/gsc/store";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const config = { configured: true as const, key: { clientEmail: "svc@p.iam.gserviceaccount.com", privateKey: pem, tokenUri: "https://oauth2.googleapis.com/token" } };
const site = "sc-domain:wisentry.us";
const now = new Date("2026-11-17T12:00:00Z");

function fakeGoogle(opts: { failInspect?: boolean } = {}) {
  const seen: { url: string; body?: string }[] = [];
  const t: GscTransport = async (r) => {
    seen.push(r);
    const ok = (v: unknown) => ({ status: 200, body: JSON.stringify(v) });
    if (r.url.includes("oauth2")) return ok({ access_token: "tok" });
    if (r.url.endsWith("/searchAnalytics/query")) {
      const dim = JSON.parse(r.body ?? "{}").dimensions[0];
      return ok({ rows: [{ keys: [dim === "query" ? "ai market research" : "https://wisentry.us/"], clicks: 3, impressions: 40, ctr: 0.075, position: 8.5 }] });
    }
    if (r.url.endsWith("/sitemaps")) return ok({ sitemap: [{ path: "https://wisentry.us/sitemap.xml", contents: [{ submitted: "5", indexed: "4" }] }] });
    if (r.url.includes("urlInspection")) {
      if (opts.failInspect) return { status: 429, body: "{}" };
      return ok({ inspectionResult: { indexStatusResult: { verdict: "PASS" } } });
    }
    return { status: 404, body: "{}" };
  };
  return { t, seen };
}

describe("dateRange", () => {
  it("ends two days before today (Search Console lags) and spans the requested days", () => {
    expect(dateRange(now, 28)).toEqual({ startDate: "2026-10-19", endDate: "2026-11-15" });
  });
});

describe("pullGsc", () => {
  it("reports not configured and makes no call", async () => {
    const { t, seen } = fakeGoogle();
    const out = await pullGsc({ config: { configured: false, reason: "GSC_KEY_FILE is not set" }, transport: t, store: memGscStore(), projectId: "p1", siteUrl: site, now });
    expect(out).toEqual({ status: "not_configured", reason: "GSC_KEY_FILE is not set" });
    expect(seen).toHaveLength(0);
  });
  it("pulls queries, pages and sitemaps for 28 days and saves them under the project", async () => {
    const { t } = fakeGoogle();
    const store = memGscStore();
    const out = await pullGsc({ config, transport: t, store, projectId: "p1", siteUrl: site, now });
    expect(out).toMatchObject({ status: "ok", queries: 1, pages: 1, sitemaps: 1, inspections: 0 });
    if (out.status !== "ok") throw new Error("unreachable");
    expect(out.id).toMatch(GSC_PULL_ID_RE);
    const saved = await store.latest("p1");
    expect(saved?.pull).toMatchObject({ siteUrl: site, startDate: "2026-10-19", endDate: "2026-11-15" });
    expect(saved?.pull.queries[0]).toMatchObject({ key: "ai market research", clicks: 3 });
    expect(await store.latest("other")).toBeUndefined();
  });
  it("inspects the given URLs, and a failed inspection is recorded without failing the pull", async () => {
    const ok = await pullGsc({ config, transport: fakeGoogle().t, store: memGscStore(), projectId: "p1", siteUrl: site, now, inspectUrls: ["https://wisentry.us/"] });
    expect(ok).toMatchObject({ status: "ok", inspections: 1, inspectionErrors: 0 });
    const failing = await pullGsc({ config, transport: fakeGoogle({ failInspect: true }).t, store: memGscStore(), projectId: "p1", siteUrl: site, now, inspectUrls: ["https://wisentry.us/"] });
    expect(failing).toMatchObject({ status: "ok", inspections: 0, inspectionErrors: 1 });
  });
  it("returns an error status, not a throw, when Google refuses the token", async () => {
    const t: GscTransport = async () => ({ status: 401, body: "{}" });
    const out = await pullGsc({ config, transport: t, store: memGscStore(), projectId: "p1", siteUrl: site, now });
    expect(out).toEqual({ status: "error", message: "Google token request failed (status 401)" });
  });
});
