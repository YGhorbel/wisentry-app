// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { config as proxyConfig } from "@/proxy";
import { createRateLimiter } from "@/server/agents/rate-limit";
import { safeNext } from "@/server/auth/magic";
import { SESSION_COOKIE } from "@/server/auth/oidc";
import { pageGate } from "@/server/auth/page-gate";
import { signSession } from "@/server/auth/session-token";
import { loadWith, type LoadDeps } from "@/server/dashboard/load-core";
import { runAction } from "@/server/dashboard/settings-core";
import { resolveSession } from "@/server/dashboard/source";

const SECRET = "s".repeat(40);
const SITE = "http://localhost:3000";
const SIGNIN = { DEPLOY_ENV: "development", AUTH_SESSION_SECRET: SECRET, AUTH_SITE_URL: SITE };
const LIVE = { ...SIGNIN, DASHBOARD_SOURCE: "live", AGENTS_URL: "http://agents.local:4111", MASTRA_INTERNAL_TOKEN: "t".repeat(32) };
const noSignin = { ...LIVE, AUTH_SESSION_SECRET: undefined };
const A = "u_AAAAAAAAAAAAAAAAAAAAAA", B = "u_BBBBBBBBBBBBBBBBBBBBBB";
const cookieFor = async (u: string) => `${SESSION_COOKIE}=${await signSession(u, SECRET)}`;
const page = (path: string, cookie?: string) => new Request(`${SITE}${path}`, { headers: cookie ? { cookie } : {} });
// D3b: a magic-link session also asks the agents server (POST /auth/session) that the founder's project still exists; here it always does.
beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) => String(url).endsWith("/auth/session") ? Response.json({ active: true }) : new Response(null, { status: 404 }))); });
afterEach(() => vi.unstubAllGlobals());

describe("resolveSession on the signed-in session (A2)", () => {
  it("returns the cookie user's proj-<userId> in live mode", async () => {
    for (const u of [A, B]) expect(await resolveSession(LIVE, page("/dashboard", await cookieFor(u)))).toEqual({ userId: u, projectId: `proj-${u}` });
  });
  it("has no session without a valid cookie in live mode, and never falls back to the dev project", async () => {
    await expect(resolveSession(LIVE, page("/dashboard"))).rejects.toThrow();
    await expect(resolveSession(LIVE, page("/dashboard", `${SESSION_COOKIE}=forged`))).rejects.toThrow();
  });
  it("keeps the fixed dev session in live mode when no sign-in is configured (development)", async () => {
    expect(await resolveSession(noSignin, page("/dashboard"))).toEqual({ userId: "dev-user", projectId: "dev-project" });
  });
  it("stays the public sample session in sample mode, cookie or not", async () => {
    const sample = { ...SIGNIN, DASHBOARD_SOURCE: "sample" };
    expect(await resolveSession(sample, page("/dashboard"))).toEqual({ userId: "sample", projectId: "sample" });
    expect(await resolveSession(sample, page("/dashboard", await cookieFor(A)))).toEqual({ userId: "sample", projectId: "sample" });
  });
});

describe("loads and writes wait for the session", () => {
  it("a rejected session gives unavailable and never fetches", async () => {
    const fetchSection = vi.fn();
    const log = vi.fn();
    const deps: LoadDeps = { mode: "live", getSession: async () => { throw new Error("signed out"); }, limiter: createRateLimiter({ max: 5, windowMs: 60_000 }), fetchSection: fetchSection as never, log, now: () => 0 };
    expect(await loadWith(deps, "mentions", { range: 30, model: "all", limit: 10 })).toEqual({ status: "error", mode: "live", code: "unavailable" });
    expect(fetchSection).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith("dash_load", expect.objectContaining({ projectId: "none", code: "no_session" }));
  });
  it("an async session reaches the fetch with the founder's own project", async () => {
    const fetchSection = vi.fn(async () => ({ status: "empty", mode: "live", reason: "no_runs" }));
    const deps: LoadDeps = { mode: "live", getSession: async () => ({ userId: A, projectId: `proj-${A}` }), limiter: createRateLimiter({ max: 5, windowMs: 60_000 }), fetchSection: fetchSection as never, log: vi.fn(), now: () => 0 };
    await loadWith(deps, "mentions", { range: 30, model: "all", limit: 10 });
    expect(fetchSection).toHaveBeenCalledWith("mentions", { userId: A, projectId: `proj-${A}` }, expect.anything());
  });
  it("a settings write with a rejected session is unavailable and sends nothing", async () => {
    const fetchFn = vi.fn();
    const r = await runAction({ env: LIVE, getSession: async () => { throw new Error("signed out"); }, limiter: createRateLimiter({ max: 5, windowMs: 60_000 }), invalidate: vi.fn(), fetchFn: fetchFn as never }, { type: "removeEntity", id: "ent_abcdefghij0123456789" });
    expect(r).toEqual({ ok: false, code: "unavailable" });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("page gate for /dashboard (A2)", () => {
  it("redirects /dashboard to /signin when signed out in live mode", async () => {
    for (const p of ["/dashboard", "/dashboard/answers", "/dashboard/settings/brand"]) {
      const r = await pageGate(page(p), LIVE);
      expect(r?.status).toBe(307);
      expect(r?.headers.get("location")).toBe(`${SITE}/signin?next=${encodeURIComponent(p)}`);
    }
    expect(await pageGate(page("/dashboard", `${SESSION_COOKIE}=forged`), LIVE)).not.toBeNull();
  });
  it("lets a signed-in founder through", async () => {
    expect(await pageGate(page("/dashboard", await cookieFor(A)), LIVE)).toBeNull();
    expect(await pageGate(page("/dashboard/mentions", await cookieFor(B)), LIVE)).toBeNull();
  });
  it("leaves the public sample board alone, and changes nothing without sign-in", async () => {
    expect(await pageGate(page("/dashboard"), { ...SIGNIN, DASHBOARD_SOURCE: "sample" })).toBeNull();
    expect(await pageGate(page("/dashboard"), SIGNIN)).toBeNull();
    expect(await pageGate(page("/dashboard"), noSignin)).toBeNull();
  });
  it("sign-in sends the founder back to the board page they asked for, and nowhere off-site", () => {
    for (const p of ["/dashboard", "/dashboard/answers", "/dashboard/settings/brand"]) expect(safeNext(p)).toBe(p);
    for (const p of ["/dashboards", "/dashboard/../api/auth/logout", "//dashboard"]) expect(safeNext(p)).toBe("/studio");
  });
  it("does not gate look-alike paths", async () => {
    expect(await pageGate(page("/dashboards"), LIVE)).toBeNull();
  });
  it("the proxy runs on /dashboard and its sub-pages", () => {
    expect(proxyConfig.matcher).toEqual(expect.arrayContaining(["/dashboard", "/dashboard/:path*"]));
  });
});

describe("compose web service (A2)", () => {
  it("reads the dashboard live", () => {
    const compose = readFileSync(new URL("../compose.yaml", import.meta.url), "utf8");
    const web = compose.slice(compose.indexOf("\n  web:"), compose.indexOf("\n  mailpit:"));
    expect(web).toMatch(/^\s+DASHBOARD_SOURCE: live\b/m);
  });
});

describe("compose agents service (bug report 2026-11-19, item 2)", () => {
  // Without INSIGHTS_ENABLED=1 the inbox routes do not mount, GET /inbox gets Mastra HTML and the web gateway answers 502.
  const compose = readFileSync(new URL("../compose.yaml", import.meta.url), "utf8");
  const agents = compose.slice(compose.indexOf("\n  agents:"), compose.indexOf("\n  fetcher:"));
  it("turns the insight modes on, so /inbox mounts without an agents env file entry", () => {
    expect(agents).toMatch(/^\s+INSIGHTS_ENABLED: "1"/m);
  });
  it("runs agents in development", () => {
    expect(agents).toMatch(/^\s+DEPLOY_ENV: development\b/m);
  });
});
