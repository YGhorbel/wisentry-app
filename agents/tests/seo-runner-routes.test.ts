// POST /seo/gsc/match and POST /seo/prompt-candidates: the A6 and A13 runners behind routes. Memory stores only; no Google call, no model.
import { describe, expect, it, vi } from "vitest";
import { memoryLeases } from "../src/lease";
import { CONSENT_VERSION, START_ROUTES, createAccessMiddleware } from "../src/projects/access";
import { memGscStore, type GscPull } from "../src/seo/gsc/store";
import { runPromptMatch } from "../src/seo/match-run";
import { memMatchStore } from "../src/seo/match-store";
import { runPromptCandidates, MIN_CANDIDATE_IMPRESSIONS } from "../src/seo/prompt-candidates";
import { refreshPromptResearch } from "../src/seo/prompt-refresh";
import { createSeoRoutes, type SeoRouteDeps } from "../src/seo/routes";
import { memCrawlStore } from "../src/seo/store";
import { memoryVisStore } from "../src/visibility/store-memory";
import { newEntityId } from "../src/visibility/types";

const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
const P = "dev-project";
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const big = MIN_CANDIDATE_IMPRESSIONS + 100;
const row = (key: string, impressions: number) => ({ key, clicks: 3, impressions, ctr: 0.1, position: 5 });
const pull = (queries: ReturnType<typeof row>[]): GscPull => ({ siteUrl: "sc-domain:acme.io", startDate: "2026-10-21", endDate: "2026-11-17", pulledAt: "2026-11-17T12:00:00.000Z", queries, pages: [], sitemaps: [], inspections: [] });

function ctx(path: string, body: unknown, headers: Record<string, string>) {
  const h = new Headers(headers);
  return { req: { header: (n: string) => h.get(n) ?? undefined, url: `http://agents${path}`, json: async () => { if (body === undefined) throw new Error("no body"); return body; } }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
}

async function setup(opts: { withPull?: boolean; withRunners?: boolean; leases?: ReturnType<typeof memoryLeases> } = {}) {
  const gsc = memGscStore(), matches = memMatchStore(), vis = memoryVisStore(), leases = opts.leases ?? memoryLeases();
  await vis.saveEntity({ id: newEntityId(), projectId: P, kind: "brand", name: "Acme", domains: ["acme.io"], aliases: [], entityKey: "acme.io", source: "user", enabled: true });
  if (opts.withPull !== false) await gsc.save(P, pull([row("crm for founders", big), row("acme pricing", big), row("tiny query here", 2)]));
  const runMatch = vi.fn((i: { projectId: string; days?: number }) => runPromptMatch({ ...i, gsc, vis, matches }));
  const runCandidates = vi.fn((i: { projectId: string; days?: number }) => runPromptCandidates({ ...i, gsc, vis, matches }));
  const routes = createSeoRoutes({ gsc, crawl: memCrawlStore(), internalToken: token, ...(opts.withRunners === false ? {} : { runners: { match: runMatch, candidates: runCandidates, leases } }) } as SeoRouteDeps) as unknown as Route[];
  const call = async (path: string, body: unknown, headers: Record<string, string> = good) => {
    const r = routes.find((x) => x.method === "POST" && x.path === path);
    if (!r) return undefined;
    const res = await r.handler(ctx(path, body, headers));
    return { status: res.status, body: (await res.json()) as any };
  };
  return { gsc, matches, vis, leases, runMatch, runCandidates, match: (b: unknown, h?: Record<string, string>) => call("/seo/gsc/match", b, h), candidates: (b: unknown, h?: Record<string, string>) => call("/seo/prompt-candidates", b, h) };
}

describe.each([["match", "/seo/gsc/match"], ["candidates", "/seo/prompt-candidates"]] as const)("POST %s route access and input", (name, path) => {
  it("is not registered without the runners dep", async () => {
    expect(await (await setup({ withRunners: false }))[name]({})).toBeUndefined();
  });
  it("is 403 without identity and runs nothing", async () => {
    const s = await setup();
    expect((await s[name]({}, {}))?.status).toBe(403);
    expect(s.runMatch).not.toHaveBeenCalled();
    expect(s.runCandidates).not.toHaveBeenCalled();
  });
  it.each([[{ days: 0 }], [{ days: 481 }], [{ days: 1.5 }], [{ days: "7" }], [{ projectId: "other" }], [{ days: 7, extra: 1 }], [[1]], ["x"]])("is 400 invalid_request on %j, and runs nothing", async (bad) => {
    const s = await setup();
    const r = await s[name](bad);
    expect(r).toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(s.runMatch).not.toHaveBeenCalled();
    expect(s.runCandidates).not.toHaveBeenCalled();
  });
  it("needs consent: START_ROUTES lists it and the middleware answers 403 consent_required", async () => {
    expect(START_ROUTES.some((r) => r.method === "POST" && r.path.test(path))).toBe(true);
    const store = { hasConsent: async () => false, owner: async () => "dev-user", grantConsent: async () => undefined, claim: async () => "dev-user" } as never;
    const mw = createAccessMiddleware({ store, internalToken: token, autoCreate: false, studio: false });
    const h = new Headers(good);
    const c = { req: { url: `http://agents${path}`, method: "POST", header: (n: string) => h.get(n) ?? undefined }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
    const res = (await mw(c, async () => undefined)) as Response;
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "consent_required", version: CONSENT_VERSION });
  });
  it("is 409 busy while the project's lease is held, and runs nothing", async () => {
    const leases = memoryLeases();
    await leases.acquire(P, "seoPromptRun", "someone-else", 60_000);
    const s = await setup({ leases });
    expect(await s[name]({})).toEqual({ status: 409, body: { status: "busy" } });
    expect(s.runMatch).not.toHaveBeenCalled();
    expect(s.runCandidates).not.toHaveBeenCalled();
  });
  it("releases the lease after a run, so a second call works", async () => {
    const s = await setup();
    expect((await s[name]({}))?.status).toBe(200);
    expect((await s[name]({}))?.status).toBe(200);
  });
  it("is 503 on an unexpected throw, leaks nothing, and releases the lease", async () => {
    const s = await setup();
    s.runMatch.mockRejectedValue(new Error("secret query text"));
    s.runCandidates.mockRejectedValue(new Error("secret query text"));
    const r = await s[name]({});
    expect(r?.status).toBe(503);
    expect(JSON.stringify(r?.body)).not.toContain("secret");
    expect(await s.leases.acquire(P, "seoPromptRun", "next", 1000)).toBe(true);
  });
});

describe("POST /seo/gsc/match", () => {
  it("returns the runner result as is, for the caller's own project, and passes days", async () => {
    const s = await setup();
    const r = await s.match({ days: 28 });
    expect(s.runMatch).toHaveBeenLastCalledWith({ projectId: P, days: 28 });
    expect(r?.status).toBe(200);
    expect(r?.body).toMatchObject({ status: "ok", noPrompts: true, method: "token_overlap_v1", counts: { queries: 3, matched: 0, unmatched: 3 } });
    expect(await s.match(undefined)).toBeDefined();
    expect(s.runMatch).toHaveBeenLastCalledWith({ projectId: P, days: undefined });
  });
  it("answers no_pull as 200 and writes nothing", async () => {
    const s = await setup({ withPull: false });
    expect(await s.match({})).toEqual({ status: 200, body: { status: "no_pull" } });
  });
});

describe("POST /seo/prompt-candidates", () => {
  it("answers no_pull and no_matches as 200", async () => {
    expect(await (await setup({ withPull: false })).candidates({})).toEqual({ status: 200, body: { status: "no_pull" } });
    const s = await setup();
    const r = await s.candidates({});
    expect(r?.status).toBe(200);
    expect(r?.body).toMatchObject({ status: "no_matches" });
  });
  it("after a match, creates disabled search_console candidates and enables nothing", async () => {
    const s = await setup();
    await s.match({});
    const r = await s.candidates({});
    expect(r?.body.status).toBe("ok");
    expect(r?.body.created.map((c: { text: string }) => c.text)).toEqual(["crm for founders"]);
    expect(r?.body.skipped).toMatchObject({ branded: 1, below_floor: 1 });
    const saved = await s.vis.listPrompts(P);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ source: "search_console", enabled: false });
  });
  it("does not double-create after the auto refresh already created them, in either order", async () => {
    const s = await setup();
    const auto = await refreshPromptResearch({ gsc: s.gsc, vis: s.vis, matches: s.matches, candidatesAuto: true }, { projectId: P });
    expect(auto).toMatchObject({ candidates: "ok", created: 1 });
    const r = await s.candidates({});
    expect(r?.body.created).toEqual([]);
    expect(r?.body.skipped.already_present).toBe(1);
    expect(await s.vis.listPrompts(P)).toHaveLength(1);

    const t = await setup();
    await t.match({});
    expect((await t.candidates({}))?.body.created).toHaveLength(1);
    const auto2 = await refreshPromptResearch({ gsc: t.gsc, vis: t.vis, matches: t.matches, candidatesAuto: true }, { projectId: P });
    expect(auto2).toMatchObject({ candidates: "ok", created: 0 });
    expect(await t.vis.listPrompts(P)).toHaveLength(1);
  });
  it("two concurrent calls create one candidate: the lease turns the loser away", async () => {
    const s = await setup();
    await s.match({});
    const [a, b] = await Promise.all([s.candidates({}), s.candidates({})]);
    expect([a?.status, b?.status].sort()).toEqual([200, 409]);
    expect(await s.vis.listPrompts(P)).toHaveLength(1);
  });
});
