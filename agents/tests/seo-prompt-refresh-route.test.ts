// POST /seo/prompt-research/refresh: re-runs the match (and candidates when enabled) on the stored pull. Fake stores only; no Google call.
import { describe, expect, it, vi } from "vitest";
import { CONSENT_VERSION, START_ROUTES, createAccessMiddleware } from "../src/projects/access";
import { memGscStore } from "../src/seo/gsc/store";
import { createSeoRoutes, type SeoRouteDeps } from "../src/seo/routes";
import { memCrawlStore } from "../src/seo/store";
import type { RefreshCounts } from "../src/seo/prompt-refresh";

const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const SECRET = "best crm for small founders";
const counts: RefreshCounts = { match: "ok", pullId: "g1", matched: 2, unmatched: 3, candidates: "ok", created: 1, skipped: { below_floor: 4 } };

function ctx(body: unknown, headers: Record<string, string>) {
  const h = new Headers(headers);
  return { req: { header: (n: string) => h.get(n) ?? undefined, url: "http://agents/seo/prompt-research/refresh", json: async () => { if (body === undefined) throw new Error("no body"); return body; } }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
}
function setup(result: RefreshCounts | Error = counts, withDep = true) {
  const refresh = vi.fn(async (_i: { projectId: string; days?: number }) => { if (result instanceof Error) throw result; return result; });
  const routes = createSeoRoutes({ gsc: memGscStore(), crawl: memCrawlStore(), internalToken: token, ...(withDep ? { refreshPrompts: refresh } : {}) } as SeoRouteDeps) as unknown as Route[];
  const post = async (body: unknown, headers: Record<string, string> = good) => {
    const r = routes.find((x) => x.method === "POST" && x.path === "/seo/prompt-research/refresh");
    if (!r) return undefined;
    const res = await r.handler(ctx(body, headers));
    return { status: res.status, body: (await res.json()) as any };
  };
  return { refresh, post };
}

describe("POST /seo/prompt-research/refresh", () => {
  it("is not registered without the refreshPrompts dep", async () => {
    expect(await setup(counts, false).post({})).toBeUndefined();
  });
  it("is 403 without identity, and runs nothing", async () => {
    const { post, refresh } = setup();
    expect((await post({}, {}))?.status).toBe(403);
    expect(refresh).not.toHaveBeenCalled();
  });
  it("is 400 on a bad body or days out of range", async () => {
    const { post, refresh } = setup();
    expect((await post({ days: 0 }))?.status).toBe(400);
    expect((await post({ days: 481 }))?.status).toBe(400);
    expect((await post({ days: 1.5 }))?.status).toBe(400);
    expect((await post({ days: "7" }))?.status).toBe(400);
    expect(refresh).not.toHaveBeenCalled();
  });
  it("is 200 with the counts, for the caller's own project, with or without a body", async () => {
    const { post, refresh } = setup();
    expect(await post({ days: 28 })).toEqual({ status: 200, body: counts });
    expect(refresh).toHaveBeenLastCalledWith({ projectId: "dev-project", days: 28 });
    expect((await post(undefined))?.status).toBe(200);
    expect(refresh).toHaveBeenLastCalledWith({ projectId: "dev-project", days: undefined });
    expect(await post({ projectId: "someone-else" })).toBeDefined();
    expect(refresh).toHaveBeenLastCalledWith({ projectId: "dev-project", days: undefined });
  });
  it("is 200 with match no_pull when there is no pull", async () => {
    const r = await setup({ match: "no_pull", candidates: "off" }).post({});
    expect(r).toEqual({ status: 200, body: { match: "no_pull", candidates: "off" } });
  });
  it("is 503 on an unexpected throw, and the body leaks nothing", async () => {
    const r = await setup(new Error(SECRET)).post({});
    expect(r?.status).toBe(503);
    expect(JSON.stringify(r?.body)).not.toContain(SECRET);
  });
  it("needs consent: START_ROUTES lists it and the middleware answers 403 consent_required", async () => {
    expect(START_ROUTES.some((r) => r.method === "POST" && r.path.test("/seo/prompt-research/refresh"))).toBe(true);
    const store = { hasConsent: async () => false, owner: async () => "dev-user", grantConsent: async () => undefined, claim: async () => "dev-user" } as never;
    const mw = createAccessMiddleware({ store, internalToken: token, autoCreate: false, studio: false });
    const h = new Headers(good);
    const c = { req: { url: "http://agents/seo/prompt-research/refresh", method: "POST", header: (n: string) => h.get(n) ?? undefined }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
    const res = (await mw(c, async () => undefined)) as Response;
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "consent_required", version: CONSENT_VERSION });
  });
});
