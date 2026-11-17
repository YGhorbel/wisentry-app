import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { memoryLeases } from "../src/lease";
import type { GscTransport } from "../src/seo/gsc/auth";
import { runGscPull, GSC_LEASE } from "../src/seo/gsc/run";
import { memGscStore } from "../src/seo/gsc/store";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const config = { configured: true as const, key: { clientEmail: "svc@p.iam.gserviceaccount.com", privateKey: pem, tokenUri: "https://oauth2.googleapis.com/token" } };
const site = "sc-domain:lumen.example";
const now = new Date("2026-11-17T12:00:00Z");

function fake() {
  const seen: string[] = [];
  const t: GscTransport = async (r) => {
    seen.push(r.url);
    const ok = (v: unknown) => ({ status: 200, body: JSON.stringify(v) });
    if (r.url.includes("oauth2")) return ok({ access_token: "tok" });
    if (r.url.endsWith("/searchAnalytics/query")) return ok({ rows: [{ keys: ["k"], clicks: 1, impressions: 10, ctr: 0.1, position: 3 }] });
    if (r.url.endsWith("/sitemaps")) return ok({ sitemap: [] });
    return { status: 404, body: "{}" };
  };
  return { t, seen };
}
const deps = (over: Partial<Parameters<typeof runGscPull>[0]> = {}) => {
  const g = fake();
  return { g, d: { config, transport: g.t, store: memGscStore(), leases: memoryLeases(), clock: () => now, ...over } };
};

describe("runGscPull", () => {
  it("exits as not_configured with no call and no lease taken", async () => {
    const { g, d } = deps({ config: { configured: false, reason: "GSC_KEY_FILE is not set" } });
    const out = await runGscPull(d, { projectId: "p1", siteUrl: site });
    expect(out).toEqual({ status: "not_configured", reason: "GSC_KEY_FILE is not set" });
    expect(g.seen).toEqual([]);
    expect(await d.leases.acquire("p1", GSC_LEASE, "other", 1000, now)).toBe(true);
  });

  it("pulls and stores once, then a second fire the same day is a no-op", async () => {
    const { g, d } = deps();
    const a = await runGscPull(d, { projectId: "p1", siteUrl: site });
    expect(a.status).toBe("ok");
    const calls = g.seen.length;
    const b = await runGscPull(d, { projectId: "p1", siteUrl: site });
    expect(b).toEqual({ status: "skipped", reason: "already pulled today" });
    expect(g.seen.length).toBe(calls);
  });

  it("pulls again the next day", async () => {
    const { d } = deps();
    await runGscPull(d, { projectId: "p1", siteUrl: site });
    const out = await runGscPull({ ...d, clock: () => new Date("2026-11-18T01:00:00Z") }, { projectId: "p1", siteUrl: site });
    expect(out.status).toBe("ok");
  });

  it("a different project is not skipped by another project's pull", async () => {
    const { d } = deps();
    await runGscPull(d, { projectId: "p1", siteUrl: site });
    expect((await runGscPull(d, { projectId: "p2", siteUrl: site })).status).toBe("ok");
  });

  it("refuses when another run holds the lease, and releases its own lease after", async () => {
    const { g, d } = deps();
    await d.leases.acquire("p1", GSC_LEASE, "someone-else", 60_000, now);
    expect(await runGscPull(d, { projectId: "p1", siteUrl: site })).toEqual({ status: "busy" });
    expect(g.seen).toEqual([]);
    const { d: d2 } = deps();
    await runGscPull(d2, { projectId: "p1", siteUrl: site });
    expect(await d2.leases.acquire("p1", GSC_LEASE, "next", 1000, now)).toBe(true);
  });

  it("releases the lease and reports an error without leaking the key", async () => {
    const { d } = deps({ transport: async () => ({ status: 500, body: "{}" }) });
    const out = await runGscPull(d, { projectId: "p1", siteUrl: site });
    expect(out.status).toBe("error");
    expect(JSON.stringify(out)).not.toContain("PRIVATE KEY");
    expect(await d.leases.acquire("p1", GSC_LEASE, "next", 1000, now)).toBe(true);
  });

  it("rejects a bad property or window before any call", async () => {
    const { g, d } = deps();
    expect((await runGscPull(d, { projectId: "p1", siteUrl: "not a site" })).status).toBe("error");
    expect((await runGscPull(d, { projectId: "p1", siteUrl: site, days: 0 })).status).toBe("error");
    expect(g.seen).toEqual([]);
  });
});
