import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GSC_SCOPE, signJwt, loadGscConfig, type GscTransport } from "../src/seo/gsc/auth";
import { GA4_SCOPE, loadGa4Config } from "../src/traffic/ga4/config";
import { buildReportBody, dateWindow, mapRows, runReport } from "../src/traffic/ga4/client";
import { pullGa4Referrals } from "../src/traffic/ga4/pull";
import { memGa4Store } from "../src/traffic/ga4/store";
import type { ReferrerEntry } from "../src/traffic/sources";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const keyJson = JSON.stringify({ client_email: "svc@p.iam.gserviceaccount.com", private_key: pem });
const LIST: ReferrerEntry[] = [{ vendor: "TestVendor", assistant: "TestAssistant", hosts: ["assistant.test"], utmSources: ["assistant-test"] }];
const env = { GA4_KEY_FILE: "/k.json", GA4_PROPERTY_ID: "123456" };

describe("scope parameter", () => {
  it("signs the GA4 scope when asked and keeps the GSC default", () => {
    const key = { clientEmail: "a@b.c", privateKey: pem, tokenUri: "https://oauth2.googleapis.com/token" };
    const claims = (jwt: string) => JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());
    expect(claims(signJwt(key, 1)).scope).toBe(GSC_SCOPE);
    expect(claims(signJwt(key, 1, GA4_SCOPE)).scope).toBe("https://www.googleapis.com/auth/analytics.readonly");
    expect(loadGscConfig({}, () => keyJson).configured).toBe(false);
  });
});

describe("loadGa4Config", () => {
  it("is not configured without the key env or the property id", () => {
    expect(loadGa4Config({ GA4_PROPERTY_ID: "1" }, () => keyJson)).toEqual({ configured: false, reason: "GA4_KEY_FILE is not set" });
    expect(loadGa4Config({ GA4_KEY_FILE: "/k" }, () => keyJson)).toEqual({ configured: false, reason: "GA4_PROPERTY_ID is not set" });
  });
  it("rejects a non numeric property id and an unreadable key without echoing the path", () => {
    expect(loadGa4Config({ ...env, GA4_PROPERTY_ID: "../x" }, () => keyJson).configured).toBe(false);
    const c = loadGa4Config(env, () => { throw new Error("ENOENT /secret"); });
    expect(c.configured).toBe(false);
    expect(JSON.stringify(c)).not.toContain("/secret");
  });
  it("loads key and property", () => {
    expect(loadGa4Config(env, () => keyJson)).toMatchObject({ configured: true, propertyId: "123456", key: { clientEmail: "svc@p.iam.gserviceaccount.com" } });
  });
});

describe("report request", () => {
  it("uses completed days only: yesterday back to 7 days ago", () => {
    expect(dateWindow(new Date("2026-11-17T10:00:00Z"))).toEqual({ startDate: "2026-11-10", endDate: "2026-11-16" });
  });
  it("asks for date, landingPage, sessionSource, sessions and filters the source on the hosts and utm values", () => {
    const b = buildReportBody({ startDate: "2026-11-10", endDate: "2026-11-16" }, LIST, 0);
    expect(b.dimensions).toEqual([{ name: "date" }, { name: "landingPage" }, { name: "sessionSource" }]);
    expect(b.metrics).toEqual([{ name: "sessions" }]);
    expect(b.dateRanges).toEqual([{ startDate: "2026-11-10", endDate: "2026-11-16" }]);
    const f = b.dimensionFilter.filter;
    expect(f.fieldName).toBe("sessionSource");
    expect(f.stringFilter.matchType).toBe("FULL_REGEXP");
    const re = new RegExp(`^(?:${f.stringFilter.value})$`, "i");
    expect(["assistant.test", "www.assistant.test", "assistant-test"].every((s) => re.test(s))).toBe(true);
    expect(re.test("xassistant.test")).toBe(false);
    expect(re.test("assistantXtest")).toBe(false);
  });
});

const row = (date: string, page: string, src: string, n: number) => ({ dimensionValues: [{ value: date }, { value: page }, { value: src }], metricValues: [{ value: String(n) }] });

describe("mapRows", () => {
  it("maps to ReferralRow, strips query strings, sums duplicates and drops unmatched sources", () => {
    const rows = mapRows([row("20261115", "/a?x=1", "assistant.test", 2), row("20261115", "/a", "assistant-test", 3), row("20261115", "/a", "other.com", 9)], LIST);
    expect(rows).toEqual([{ day: "2026-11-15", path: "/a", kind: "referral", vendor: "TestVendor", name: "TestAssistant", visits: 5 }]);
  });
});

const tokenOk = { status: 200, body: JSON.stringify({ access_token: "tok" }) };
function transport(report: unknown, calls: { url: string; body?: string; auth?: string }[] = []): GscTransport {
  return async (r) => {
    calls.push({ url: r.url, body: r.body, auth: r.headers.authorization });
    if (r.url.includes("oauth2")) return tokenOk;
    return { status: 200, body: JSON.stringify(report) };
  };
}

describe("runReport", () => {
  it("posts to the property and surfaces the thresholding and other-row flags", async () => {
    const calls: { url: string; body?: string; auth?: string }[] = [];
    const t = transport({ rows: [row("20261115", "/a", "assistant.test", 1)], rowCount: 1, metadata: { subjectToThresholding: true, dataLossFromOtherRow: true } }, calls);
    const out = await runReport(t, "tok", "123456", { startDate: "2026-11-10", endDate: "2026-11-16" }, LIST);
    expect(calls[0].url).toBe("https://analyticsdata.googleapis.com/v1beta/properties/123456:runReport");
    expect(calls[0].auth).toBe("Bearer tok");
    expect(out).toMatchObject({ subjectToThresholding: true, dataLossFromOtherRow: true });
    expect(out.rows).toHaveLength(1);
  });
  it("pages until rowCount is reached and reports only the status on failure", async () => {
    let n = 0;
    const t: GscTransport = async () => { n++; return { status: 200, body: JSON.stringify({ rows: [row("20261115", `/p${n}`, "assistant.test", 1)], rowCount: 2 }) }; };
    const out = await runReport(t, "tok", "1", { startDate: "2026-11-10", endDate: "2026-11-16" }, LIST, 1);
    expect(out.rows.map((r) => r.dimensionValues[1].value)).toEqual(["/p1", "/p2"]);
    const bad: GscTransport = async () => ({ status: 403, body: "secret detail" });
    const err = await runReport(bad, "tok", "1", { startDate: "a", endDate: "b" }, LIST).catch((e: Error) => e);
    expect((err as Error).message).toContain("status 403");
    expect((err as Error).message).not.toContain("secret");
  });
});

describe("pullGa4Referrals", () => {
  const now = new Date("2026-11-17T10:00:00Z");
  it("returns no_referrer_list and makes no call only when an empty list is passed", async () => {
    const calls: unknown[] = [];
    const t: GscTransport = async (r) => { calls.push(r); return tokenOk; };
    const r = await pullGa4Referrals({ projectId: "p1", env, readFile: () => keyJson, transport: t, referrers: [], store: memGa4Store(), now });
    expect(r.status).toBe("no_referrer_list");
    expect(calls).toHaveLength(0);
  });
  it("uses the real AI_REFERRERS by default: no longer no_referrer_list, and counts chatgpt.com rows", async () => {
    const t = transport({ rows: [row("20261115", "/a", "chatgpt.com", 3), row("20261115", "/a", "notchatgpt.com", 9)], rowCount: 2 });
    const r = await pullGa4Referrals({ projectId: "p1", env, readFile: () => keyJson, transport: t, store: memGa4Store(), now });
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.rows).toEqual([{ day: "2026-11-15", path: "/a", kind: "referral", vendor: "OpenAI", name: "ChatGPT", visits: 3 }]);
  });
  it("returns not_configured without a call", async () => {
    const r = await pullGa4Referrals({ projectId: "p1", env: {}, readFile: () => keyJson, transport: transport({}), referrers: LIST, store: memGa4Store(), now });
    expect(r).toMatchObject({ status: "not_configured" });
  });
  it("stores daily counts, replaces the window on refresh, and flags a lower bound", async () => {
    const store = memGa4Store();
    const t1 = transport({ rows: [row("20261115", "/a", "assistant.test", 4)], rowCount: 1, metadata: { subjectToThresholding: true } });
    const r1 = await pullGa4Referrals({ projectId: "p1", env, readFile: () => keyJson, transport: t1, referrers: LIST, store, now });
    expect(r1).toMatchObject({ status: "ok", lowerBound: true, subjectToThresholding: true, dataLossFromOtherRow: false, startDate: "2026-11-10", endDate: "2026-11-16" });
    expect(await store.list("p1", "2026-11-10", "2026-11-16")).toHaveLength(1);
    const t2 = transport({ rows: [row("20261115", "/a", "assistant.test", 6)], rowCount: 1 });
    await pullGa4Referrals({ projectId: "p1", env, readFile: () => keyJson, transport: t2, referrers: LIST, store, now });
    const rows = await store.list("p1", "2026-11-10", "2026-11-16");
    expect(rows.map((x) => x.visits)).toEqual([6]);
    expect(await store.list("p2", "2026-11-10", "2026-11-16")).toEqual([]);
  });
  it("returns error with the status only when Google fails, and never throws", async () => {
    const t: GscTransport = async () => ({ status: 500, body: "boom svc@p.iam.gserviceaccount.com" });
    const r = await pullGa4Referrals({ projectId: "p1", env, readFile: () => keyJson, transport: t, referrers: LIST, store: memGa4Store(), now });
    expect(r.status).toBe("error");
    expect(JSON.stringify(r)).not.toContain("svc@");
  });
});
