import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { memoryProjectStore } from "../src/projects/store";
import { createProjectSiteService, GscNotConfiguredError, GscPropertyNotAccessibleError, ProjectNotFoundError } from "../src/projects/site";
import type { GscTransport } from "../src/seo/gsc/auth";
import { listSites } from "../src/seo/gsc/client";
import { listAccessibleProperties } from "../src/seo/gsc/properties";
import { memoryLeases } from "../src/lease";
import { runGscPull } from "../src/seo/gsc/run";
import { memGscStore } from "../src/seo/gsc/store";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const config = { configured: true as const, key: { clientEmail: "svc@p.iam.gserviceaccount.com", privateKey: pem, tokenUri: "https://oauth2.googleapis.com/token" } };
const now = new Date("2026-11-17T12:00:00Z");

function fake(entries: { siteUrl: string; permissionLevel: string }[]) {
  const seen: string[] = [];
  const t: GscTransport = async (r) => {
    seen.push(`${r.method} ${r.url}`);
    const ok = (v: unknown) => ({ status: 200, body: JSON.stringify(v) });
    if (r.url.includes("oauth2")) return ok({ access_token: "tok" });
    if (r.url === "https://www.googleapis.com/webmasters/v3/sites") return ok({ siteEntry: entries });
    if (r.url.endsWith("/searchAnalytics/query")) return ok({ rows: [] });
    if (r.url.endsWith("/sitemaps")) return ok({ sitemap: [] });
    return { status: 404, body: "{}" };
  };
  return { t, seen };
}
const E = [
  { siteUrl: "sc-domain:a.example", permissionLevel: "siteOwner" },
  { siteUrl: "https://b.example/", permissionLevel: "siteFullUser" },
  { siteUrl: "sc-domain:c.example", permissionLevel: "siteUnverifiedUser" },
];

describe("listSites / listAccessibleProperties", () => {
  it("lists the entries and drops unverified ones", async () => {
    const g = fake(E);
    expect(await listSites(g.t, "tok")).toHaveLength(3);
    expect(await listAccessibleProperties(config, g.t)).toEqual(["sc-domain:a.example", "https://b.example/"]);
  });
  it("returns an empty list when the account sees nothing", async () => {
    expect(await listAccessibleProperties(config, fake([]).t)).toEqual([]);
  });
});

describe("project site service", () => {
  const mk = (over: { brief?: string; entries?: typeof E; cfg?: Parameters<typeof createProjectSiteService>[0]["config"] } = {}) => {
    const g = fake(over.entries ?? E);
    const store = memoryProjectStore();
    void store.claim("p1", "u1");
    const svc = createProjectSiteService({ store, latestBriefUrl: async () => over.brief, config: over.cfg ?? config, transport: g.t });
    return { svc, store, g };
  };

  it("site_url defaults to the latest Brief url when unset", async () => {
    const { svc } = mk({ brief: "https://lumen.example/" });
    expect(await svc.siteUrl("p1")).toBe("https://lumen.example/");
  });
  it("a stored site_url wins over the Brief url", async () => {
    const { svc } = mk({ brief: "https://lumen.example/" });
    await svc.setSiteUrl("p1", "https://own.example/");
    expect(await svc.siteUrl("p1")).toBe("https://own.example/");
  });
  it("site_url is undefined with no stored value and no Brief", async () => {
    expect(await mk().svc.siteUrl("p1")).toBeUndefined();
  });
  it("setting a site on an unknown project is a typed error", async () => {
    await expect(mk().svc.setSiteUrl("nope", "https://x.example/")).rejects.toBeInstanceOf(ProjectNotFoundError);
  });
  it("rejects a malformed site_url", async () => {
    await expect(mk().svc.setSiteUrl("p1", "not a url")).rejects.toThrow();
  });

  it("sets a gsc_property the service account can see", async () => {
    const { svc } = mk();
    await svc.setGscProperty("p1", "sc-domain:a.example");
    expect(await svc.gscProperty("p1")).toBe("sc-domain:a.example");
  });
  it("refuses a property the account cannot see, with a typed error, and stores nothing", async () => {
    const { svc } = mk();
    await expect(svc.setGscProperty("p1", "sc-domain:other.example")).rejects.toBeInstanceOf(GscPropertyNotAccessibleError);
    await expect(svc.setGscProperty("p1", "sc-domain:c.example")).rejects.toBeInstanceOf(GscPropertyNotAccessibleError);
    expect(await svc.gscProperty("p1")).toBeUndefined();
  });
  it("refuses with a typed error when GSC is not configured, with no call", async () => {
    const { svc, g } = mk({ cfg: { configured: false, reason: "x" } });
    await expect(svc.setGscProperty("p1", "sc-domain:a.example")).rejects.toBeInstanceOf(GscNotConfiguredError);
    expect(g.seen).toEqual([]);
  });
  it("clears the property with null without any Google call", async () => {
    const { svc, g } = mk();
    await svc.setGscProperty("p1", "sc-domain:a.example");
    g.seen.length = 0;
    await svc.setGscProperty("p1", null);
    expect(await svc.gscProperty("p1")).toBeUndefined();
    expect(g.seen).toEqual([]);
  });
});

describe("runGscPull with a project property", () => {
  const base = (g: ReturnType<typeof fake>, over: Partial<Parameters<typeof runGscPull>[0]> = {}) => ({ config, transport: g.t, store: memGscStore(), leases: memoryLeases(), clock: () => now, ...over });

  it("uses the project's gsc_property when no siteUrl is passed", async () => {
    const g = fake(E);
    const out = await runGscPull(base(g, { projectProperty: async () => "sc-domain:a.example" }), { projectId: "p1" });
    expect(out.status).toBe("ok");
    expect(g.seen.some((s) => s.includes(encodeURIComponent("sc-domain:a.example")))).toBe(true);
  });
  it("errors when no siteUrl and no project property", async () => {
    const out = await runGscPull(base(fake(E)), { projectId: "p1" });
    expect(out.status).toBe("error");
  });
  it("keeps current behaviour when an explicit siteUrl is passed and no checks are wired", async () => {
    const g = fake(E);
    const out = await runGscPull(base(g), { projectId: "p1", siteUrl: "sc-domain:zzz.example" });
    expect(out.status).toBe("ok");
    expect(g.seen.some((s) => s.endsWith("/v3/sites"))).toBe(false);
  });
  it("refuses a property the account cannot see when the check is wired, before any data call", async () => {
    const g = fake(E);
    const out = await runGscPull(base(g, { checkAccessible: true }), { projectId: "p1", siteUrl: "sc-domain:zzz.example" });
    expect(out).toEqual({ status: "property_not_accessible" });
    expect(g.seen.some((s) => s.includes("searchAnalytics"))).toBe(false);
  });
  it("pulls a visible property when the check is wired", async () => {
    const out = await runGscPull(base(fake(E), { checkAccessible: true }), { projectId: "p1", siteUrl: "sc-domain:a.example" });
    expect(out.status).toBe("ok");
  });
});

describe("migration 0029", () => {
  const sql = readFileSync(new URL("../migrations/0029_project_site.sql", import.meta.url), "utf8");
  it("adds both columns idempotently to app.projects", () => {
    expect(sql).toMatch(/ALTER TABLE app\.projects/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS site_url/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS gsc_property/);
  });
});
