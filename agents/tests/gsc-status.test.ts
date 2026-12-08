import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GSC_SCOPE, loadGscConfig, type GscTransport } from "../src/seo/gsc/auth";
import { checkGscConnection } from "../src/seo/gsc/status";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const email = "svc-hidden@proj.iam.gserviceaccount.com";
const keyJson = JSON.stringify({ type: "service_account", client_email: email, private_key: pem, token_uri: "https://oauth2.googleapis.com/token" });
const config = loadGscConfig({ GSC_KEY_FILE: "/k.json" }, () => keyJson);
const site = "sc-domain:wisentry.us";
const now = new Date("2026-11-19T12:00:00Z");

type Req = Parameters<GscTransport>[0];
function fakeGoogle(opts: { tokenStatus?: number; queryStatus?: number; rows?: number } = {}) {
  const seen: Req[] = [];
  const t: GscTransport = async (r) => {
    seen.push(r);
    if (r.url.includes("oauth2")) return opts.tokenStatus ? { status: opts.tokenStatus, body: "{}" } : { status: 200, body: JSON.stringify({ access_token: "tok-secret-abc" }) };
    if (r.url.endsWith("/searchAnalytics/query")) {
      if (opts.queryStatus) return { status: opts.queryStatus, body: JSON.stringify({ error: { message: "user cannot see sc-domain:wisentry.us" } }) };
      const rows = Array.from({ length: opts.rows ?? 3 }, (_, i) => ({ keys: [`private query ${i}`], clicks: 1, impressions: 10, ctr: 0.1, position: 4 }));
      return { status: 200, body: JSON.stringify({ rows }) };
    }
    return { status: 404, body: "{}" };
  };
  return { t, seen };
}

const jwtPayload = (body: string | undefined) => JSON.parse(Buffer.from(new URLSearchParams(body).get("assertion")!.split(".")[1], "base64url").toString());

describe("checkGscConnection", () => {
  it("is not_configured with no key and makes no call", async () => {
    const { t, seen } = fakeGoogle();
    const out = await checkGscConnection({ config: { configured: false, reason: "GSC_KEY_FILE is not set" }, transport: t, siteUrl: site, now });
    expect(out).toEqual({ status: "not_configured", reason: "GSC_KEY_FILE is not set" });
    expect(seen).toHaveLength(0);
  });

  it("authenticates with the key on the read-only scope and runs one Search Analytics query", async () => {
    const { t, seen } = fakeGoogle({ rows: 3 });
    const out = await checkGscConnection({ config, transport: t, siteUrl: site, now });
    expect(out).toEqual({ status: "connected", rows: 3 });
    expect(seen).toHaveLength(2);
    expect(jwtPayload(seen[0].body)).toMatchObject({ iss: email, scope: GSC_SCOPE });
    expect(GSC_SCOPE).toBe("https://www.googleapis.com/auth/webmasters.readonly");
    expect(seen[1]).toMatchObject({ method: "POST", url: `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query` });
    expect(seen[1].headers.authorization).toBe("Bearer tok-secret-abc");
    expect(JSON.parse(seen[1].body ?? "")).toMatchObject({ dimensions: ["query"], startDate: "2026-10-21", endDate: "2026-11-17", startRow: 0 });
  });

  it("is connected with zero rows when the property has no data yet", async () => {
    expect(await checkGscConnection({ config, transport: fakeGoogle({ rows: 0 }).t, siteUrl: site, now })).toEqual({ status: "connected", rows: 0 });
  });

  it("never pages: a full first page is still one query", async () => {
    const { t, seen } = fakeGoogle({ rows: 25 });
    expect(await checkGscConnection({ config, transport: t, siteUrl: site, now, rowLimit: 25 })).toEqual({ status: "connected", rows: 25 });
    expect(seen.filter((r) => r.url.endsWith("/searchAnalytics/query"))).toHaveLength(1);
  });

  it("reports property_not_accessible when Google answers 403 to the query", async () => {
    expect(await checkGscConnection({ config, transport: fakeGoogle({ queryStatus: 403 }).t, siteUrl: site, now })).toEqual({ status: "property_not_accessible" });
  });

  it("reports an error status, not a throw, when Google refuses the key", async () => {
    expect(await checkGscConnection({ config, transport: fakeGoogle({ tokenStatus: 401 }).t, siteUrl: site, now })).toEqual({ status: "error", message: "Google token request failed (status 401)" });
    expect(await checkGscConnection({ config, transport: fakeGoogle({ queryStatus: 500 }).t, siteUrl: site, now })).toEqual({ status: "error", message: "Search Console request failed (status 500)" });
    const boom: GscTransport = async () => { throw new Error("socket hang up near tok-secret-abc"); };
    expect(await checkGscConnection({ config, transport: boom, siteUrl: site, now })).toEqual({ status: "error", message: "Search Console check failed" });
  });

  it("returns no token, client email, key, site or query text in any result", async () => {
    const outs = [
      await checkGscConnection({ config, transport: fakeGoogle().t, siteUrl: site, now }),
      await checkGscConnection({ config, transport: fakeGoogle({ queryStatus: 403 }).t, siteUrl: site, now }),
      await checkGscConnection({ config, transport: fakeGoogle({ queryStatus: 500 }).t, siteUrl: site, now }),
    ];
    const text = JSON.stringify(outs);
    for (const s of ["tok-secret", email, "PRIVATE KEY", "wisentry.us", "private query"]) expect(text).not.toContain(s);
  });

  it("reads a key file the way compose mounts it and authenticates with it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gsc-mount-"));
    writeFileSync(join(dir, "gsc-key.json"), keyJson, { mode: 0o600 });
    const fromFile = loadGscConfig({ GSC_KEY_FILE: join(dir, "gsc-key.json") }, (p) => readFileSync(p, "utf8"));
    const { t, seen } = fakeGoogle({ rows: 1 });
    expect(await checkGscConnection({ config: fromFile, transport: t, siteUrl: site, now })).toEqual({ status: "connected", rows: 1 });
    expect(jwtPayload(seen[0].body).iss).toBe(email);
  });
});
