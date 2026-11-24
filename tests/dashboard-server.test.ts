import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("server-only", () => ({}));

import { agentsGetJson, createLiveSource } from "@/server/dashboard/live";
import { readDashboardConfig } from "@/server/dashboard/config";
import { NotCached, cacheLifeFor, callSection, loadWith, settle, type LoadDeps } from "@/server/dashboard/load-core";
import { ALLOWED_LOG_KEYS, logDash } from "@/server/dashboard/log";
import { createRateLimiter } from "@/server/agents/rate-limit";
import { assertBuildEnv } from "@/lib/build-env";
import type { Sourced } from "@/lib/dashboard/source/types";

const AGENTS = { AGENTS_URL: "http://agents.local:4111/", MASTRA_INTERNAL_TOKEN: "t".repeat(32) };
const SESSION = { userId: "dev-user", projectId: "dev-project" };
const cfg = { baseUrl: "http://agents.local:4111", token: "tok_secret_value_1234567890", timeoutMs: 50 };
const schema = z.object({ n: z.number() });
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

describe("readDashboardConfig", () => {
  it("is sample by default", () => {
    expect(readDashboardConfig({}).source).toBe("sample");
    expect(readDashboardConfig({ DASHBOARD_SOURCE: "sample", DEPLOY_ENV: "production" }).source).toBe("sample");
  });
  it("live throws in production", () => {
    expect(() => readDashboardConfig({ DASHBOARD_SOURCE: "live", DEPLOY_ENV: "production", ...AGENTS })).toThrow(/production/);
  });
  it("live without agents settings throws", () => {
    expect(() => readDashboardConfig({ DASHBOARD_SOURCE: "live", DEPLOY_ENV: "development" })).toThrow(/AGENTS_URL/);
  });
  it("live with agents settings returns them", () => {
    const c = readDashboardConfig({ DASHBOARD_SOURCE: "live", DEPLOY_ENV: "development", ...AGENTS });
    expect(c.source).toBe("live");
    expect(c.agents?.baseUrl).toBe("http://agents.local:4111");
  });
  it("an unknown value throws instead of silently using sample", () => {
    expect(() => readDashboardConfig({ DASHBOARD_SOURCE: "lvie" })).toThrow(/DASHBOARD_SOURCE/);
  });
  it("the production build refuses live", () => {
    expect(() => assertBuildEnv({ DEPLOY_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://x.test", NEXT_PUBLIC_TURNSTILE_SITE_KEY: "k", DASHBOARD_SOURCE: "live" })).toThrow(/DASHBOARD_SOURCE/);
  });
});

describe("agentsGetJson", () => {
  it("sends the bearer and identity headers and validates the body", async () => {
    const fetchFn = vi.fn(async () => res(200, { n: 3 }));
    const r = await agentsGetJson(cfg, SESSION, "/visibility/x?a=1", schema, fetchFn as unknown as typeof fetch);
    expect(r).toEqual({ kind: "ok", data: { n: 3 } });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://agents.local:4111/visibility/x?a=1");
    expect(init.headers).toMatchObject({ authorization: `Bearer ${cfg.token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" });
  });
  it("maps a timeout to unavailable", async () => {
    const hang = ((_u: string, init: RequestInit) => new Promise((_ok, no) => init.signal?.addEventListener("abort", () => no(new DOMException("a", "AbortError"))))) as unknown as typeof fetch;
    expect(await agentsGetJson(cfg, SESSION, "/x", schema, hang)).toEqual({ kind: "error", code: "unavailable" });
  });
  it("maps 500 and a refused connection to unavailable", async () => {
    expect(await agentsGetJson(cfg, SESSION, "/x", schema, (async () => res(500, {})) as unknown as typeof fetch)).toEqual({ kind: "error", code: "unavailable" });
    expect(await agentsGetJson(cfg, SESSION, "/x", schema, (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch)).toEqual({ kind: "error", code: "unavailable" });
  });
  it("maps 404 to not_found, 429 to rate_limited", async () => {
    expect(await agentsGetJson(cfg, SESSION, "/x", schema, (async () => res(404, {})) as unknown as typeof fetch)).toEqual({ kind: "not_found" });
    expect(await agentsGetJson(cfg, SESSION, "/x", schema, (async () => res(429, {})) as unknown as typeof fetch)).toEqual({ kind: "error", code: "rate_limited" });
  });
  it("maps a malformed body to bad_data", async () => {
    expect(await agentsGetJson(cfg, SESSION, "/x", schema, (async () => res(200, { n: "x" })) as unknown as typeof fetch)).toEqual({ kind: "error", code: "bad_data" });
  });
});

describe("live source without connection details", () => {
  const live = createLiveSource();
  const q = { projectId: "dev-project", range: 30 as const, model: "all" as const };
  it("mentions and answers are empty, not sample numbers", async () => {
    expect(await live.mentions(q)).toEqual({ status: "empty", mode: "live", reason: "no_runs" });
    expect(await live.answers({ ...q, limit: 5 })).toEqual({ status: "empty", mode: "live", reason: "no_runs" });
  });
  it("core and settings are empty until a brand is seeded", async () => {
    expect(await live.core("dev-project")).toEqual({ status: "empty", mode: "live", reason: "no_brand" });
    expect(await live.settings("dev-project")).toEqual({ status: "empty", mode: "live", reason: "no_brand" });
  });
  it("sources and searches are empty until there are runs, and seo until there is data, not sample numbers", async () => {
    expect(await live.sources(q)).toEqual({ status: "empty", mode: "live", reason: "no_runs" });
    expect(await live.searches(q)).toEqual({ status: "empty", mode: "live", reason: "no_runs" });
    expect(await live.seo(q)).toEqual({ status: "empty", mode: "live", reason: "no_data" });
  });
});

describe("loadWith", () => {
  const okResult: Sourced<{ x: number }> = { status: "ok", mode: "sample", isSample: true, asOf: "2026-11-09T00:00:00.000Z", data: { x: 1 } };
  const base = (over: Partial<LoadDeps> = {}): LoadDeps => ({
    mode: "sample",
    getSession: () => SESSION,
    limiter: createRateLimiter({ max: 120, windowMs: 60_000 }),
    fetchSection: vi.fn(async () => okResult) as unknown as LoadDeps["fetchSection"],
    log: vi.fn(),
    now: () => 0,
    ...over,
  });
  const p = { range: 30 as const, model: "all" as const, limit: 10 };

  it("passes a good result through and logs ids and counts only", async () => {
    const deps = base();
    expect(await loadWith(deps, "mentions", p)).toBe(okResult);
    expect(deps.log).toHaveBeenCalledWith("dash_load", expect.objectContaining({ projectId: "dev-project", section: "mentions", status: "ok" }));
  });
  it("the 121st load in a minute is rate_limited and does not fetch", async () => {
    const deps = base();
    for (let i = 0; i < 120; i++) await loadWith(deps, "mentions", p);
    const r = await loadWith(deps, "mentions", p);
    expect(r).toEqual({ status: "error", mode: "sample", code: "rate_limited" });
    expect(deps.fetchSection).toHaveBeenCalledTimes(120);
  });
  it("a failing session gives unavailable", async () => {
    const r = await loadWith(base({ getSession: () => { throw new Error("no auth"); } }), "seo", p);
    expect(r).toEqual({ status: "error", mode: "sample", code: "unavailable" });
  });
  it("a throwing fetch gives unavailable", async () => {
    const r = await loadWith(base({ fetchSection: (async () => { throw new Error("boom"); }) as unknown as LoadDeps["fetchSection"] }), "seo", p);
    expect(r).toEqual({ status: "error", mode: "sample", code: "unavailable" });
  });
});

describe("settle (errors are never cached)", () => {
  it("unwraps a NotCached error into its result", async () => {
    const bad: Sourced<unknown> = { status: "error", mode: "live", code: "bad_data" };
    expect(await settle("live", async () => { throw new NotCached(bad); })).toBe(bad);
  });
  it("turns any other error into unavailable", async () => {
    expect(await settle("live", async () => { throw new Error("x"); })).toEqual({ status: "error", mode: "live", code: "unavailable" });
  });
  it("returns an ok result unchanged", async () => {
    const ok: Sourced<unknown> = { status: "ok", mode: "sample", isSample: true, asOf: "a", data: 1 };
    expect(await settle("sample", async () => ok)).toBe(ok);
  });
});

describe("a non-ok result must not be stored, and must still reach the page", () => {
  const empty: Sourced<unknown> = { status: "empty", mode: "live", reason: "no_brand" };
  it("lives for no time when the result is empty or an error", () => {
    expect(cacheLifeFor(empty)).toMatchObject({ revalidate: 0 });
    expect(cacheLifeFor({ status: "error", mode: "live", code: "unavailable" })).toMatchObject({ revalidate: 0 });
  });
  it("keeps the normal lifetime for an ok result", () => {
    expect(cacheLifeFor({ status: "ok", mode: "live", isSample: false, asOf: "a", data: 1 })).toMatchObject({ revalidate: 900 });
  });
  it("a settings reply with no brand is the no_brand empty state and survives settle", async () => {
    const reply = {
      settings: { engines: [], cadence: "daily", timezone: "UTC", paused: false, maxUsdRun: 1, maxUsdMonth: 10, seededBriefVersion: null },
      entities: [{ id: "ent_abcdefghij0123456789", kind: "competitor", name: "Rival", domains: ["rival.example.com"], aliases: [], entityKey: "rival", source: "user", enabled: true }],
      prompts: [],
    };
    const source = createLiveSource({ cfg, session: SESSION, fetchFn: (async () => res(200, reply)) as unknown as typeof fetch });
    const r = await callSection(source, "settings", "dev-project", { range: 30, model: "all", limit: 10 });
    expect(r).toEqual({ status: "empty", mode: "live", reason: "no_brand" });
    expect(await settle("live", async () => r)).toEqual(r);
  });
});

describe("logDash", () => {
  beforeEach(() => vi.restoreAllMocks());
  it("writes one JSON line with only the allowed keys", () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    logDash("dash_load", { projectId: "dev-project", section: "mentions", status: "ok", ms: 4, count: 2 });
    const line = JSON.parse(String(spy.mock.calls[0][0])) as Record<string, unknown>;
    expect(Object.keys(line).filter((k) => k !== "event").every((k) => (ALLOWED_LOG_KEYS as readonly string[]).includes(k))).toBe(true);
  });
  it("drops any key outside the list at runtime", () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    logDash("dash_load", { projectId: "p", section: "s", status: "ok", ms: 1, promptText: "secret idea" } as never);
    expect(String(spy.mock.calls[0][0])).not.toContain("secret idea");
  });
});
