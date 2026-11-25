// Founder chat step 6: POST /studio/route. The gateway sends one ask; the project comes from the trusted headers only. Fakes only.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRouterRoutes } from "../src/ask-router/routes";
import type { RouteResult } from "../src/ask-router/router";

const TOKEN = "t".repeat(32);
const ID = { authorization: `Bearer ${TOKEN}`, "x-wisentry-user": "u1", "x-wisentry-project": "p1" };
const CANARY = "CANARY-founder@example.com-how do my reviews compare";

type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
type RouteFn = (projectId: string, text: string, signal?: AbortSignal) => Promise<RouteResult>;

const DEV = { DEPLOY_ENV: "development" };

function harness(fn?: RouteFn, env: Record<string, string | undefined> = DEV) {
  const seen: { projectId: string; text: string }[] = [];
  const route = fn ?? (async (projectId: string, text: string) => { seen.push({ projectId, text }); return { widgetId: "share", stage: 1, outcome: "hit" } as RouteResult; });
  const rs = createRouterRoutes({ internalToken: TOKEN, route, env }) as unknown as Route[];
  const call = async (body: string, headers: Record<string, string> = ID) => {
    const raw = new Request("http://x/studio/route", { method: "POST", body, headers: { "content-type": "application/json", ...headers } });
    const h = new Headers(headers);
    return rs[0]!.handler({ req: { url: raw.url, raw, header: (n: string) => h.get(n) ?? undefined, param: () => undefined }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) });
  };
  return { rs, call, seen };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("POST /studio/route", () => {
  it("is one POST route on the studio path", () => {
    expect(harness().rs.map((r) => [r.method, r.path])).toEqual([["POST", "/studio/route"]]);
  });
  it("routes the ask for the trusted project and returns the result", async () => {
    const h = harness();
    const res = await h.call(JSON.stringify({ text: "what is my share of voice" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ widgetId: "share", stage: 1, outcome: "hit" });
    expect(h.seen).toEqual([{ projectId: "p1", text: "what is my share of voice" }]);
  });
  it("answers 401 without a trusted identity, and routes nothing", async () => {
    const h = harness();
    const { authorization: _a, ...noToken } = ID;
    const { "x-wisentry-project": _p, ...noProject } = ID;
    for (const hd of [noToken, noProject, { ...ID, authorization: `Bearer ${"x".repeat(32)}` }]) {
      expect((await h.call(JSON.stringify({ text: "x" }), hd)).status).toBe(401);
    }
    expect(h.seen).toEqual([]);
  });
  it("answers 403 outside DEPLOY_ENV=development, before the identity check, and routes nothing", async () => {
    const { authorization: _a, ...noToken } = ID;
    for (const env of [{}, { DEPLOY_ENV: "production" }, { DEPLOY_ENV: "staging" }, { DEPLOY_ENV: "Development" }]) {
      const h = harness(undefined, env);
      for (const hd of [ID, noToken]) {
        const res = await h.call(JSON.stringify({ text: "what is my share of voice" }), hd);
        expect(res.status, JSON.stringify(env)).toBe(403);
        expect(await res.json()).toEqual({ error: "Forbidden" });
      }
      expect(h.seen).toEqual([]);
    }
  });
  it("reads the process env when no env is passed", async () => {
    const seen: string[] = [];
    const rs = createRouterRoutes({ internalToken: TOKEN, route: async (_p, text) => { seen.push(text); return { widgetId: "share", stage: 1, outcome: "hit" } as RouteResult; } }) as unknown as Route[];
    const raw = new Request("http://x/studio/route", { method: "POST", body: JSON.stringify({ text: "x" }), headers: { "content-type": "application/json", ...ID } });
    const h = new Headers(ID);
    const c = { req: { url: raw.url, raw, header: (n: string) => h.get(n) ?? undefined, param: () => undefined }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
    vi.stubEnv("DEPLOY_ENV", "test");
    expect((await rs[0]!.handler(c)).status).toBe(403);
    expect(seen).toEqual([]);
  });
  it("answers 400 for a body over 2 KB, a text over 500 characters, an empty text, an extra key, empty or non-JSON", async () => {
    const h = harness();
    const bodies = [
      JSON.stringify({ text: "x", pad: "y".repeat(2100) }),
      JSON.stringify({ text: "x".repeat(501) }),
      JSON.stringify({ text: "" }),
      JSON.stringify({ text: "   " }),
      JSON.stringify({ text: "x", projectId: "p2" }),
      JSON.stringify({}), "", "not json",
    ];
    for (const b of bodies) expect((await h.call(b)).status).toBe(400);
    expect(h.seen).toEqual([]);
  });
  it("answers 503 when routing throws, and logs no ask text", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const h = harness(async () => { throw new Error(`boom ${CANARY}`); });
    const res = await h.call(JSON.stringify({ text: CANARY }));
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain("CANARY");
    expect(warn.mock.calls.flat().map(String).join("\n")).not.toContain("CANARY");
  });
});
