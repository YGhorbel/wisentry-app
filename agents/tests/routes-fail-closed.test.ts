import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Mastra } from "@mastra/core/mastra";
import { registerApiRoute, type ApiRoute } from "@mastra/core/server";
import { InMemoryStore } from "@mastra/core/storage";
import { createHonoServer } from "@mastra/deployer/server";
import { buildMastra } from "../src/mastra/factory";
import { mockModel } from "./helpers/mock-model";
import { createRouterRoutes } from "../src/ask-router/routes";
import { createCapabilityMissRoutes } from "../src/capability/routes";
import { createDigestRoutes } from "../src/digest/routes";
import { createInboxRoutes } from "../src/inbox/routes";
import { createMentionRoutes } from "../src/listener/mentions";
import { createMonitorRoutes } from "../src/monitor/routes";
import { createOnboardingRoutes } from "../src/onboarding/routes";
import { createPageWatchRoutes } from "../src/pagewatch/routes";
import { createPrivacyRoutes } from "../src/privacy/routes";
import { createConsentRoutes, createProjectRoutes } from "../src/projects/access";
import { createClassChangeRoutes } from "../src/projects/class-change";
import { createFirstRunRoutes } from "../src/projects/first-run-routes";
import { createProjectSiteRoutes } from "../src/projects/site-routes";
import { createReportRoutes } from "../src/report/routes";
import { createSeoRoutes } from "../src/seo/routes";
import { createRunnerRoutes } from "../src/seo/runner-routes";
import { createSigninRoutes } from "../src/signin/routes";
import { createStudioRoutes } from "../src/studio/routes";
import { createTrafficRoutes } from "../src/traffic/routes";
import { createClaimsRoute } from "../src/visibility/claims-route";
import { createGapListRoute } from "../src/visibility/gap-list-route";
import { createVisibilityRoutes } from "../src/visibility/routes";
import { createVisibilityRunRoute } from "../src/visibility/run-route";

/**
 * Founder chat plan, step 11 (prep): every custom route the agents server mounts fails closed. Without the internal bearer token, or with a
 * wrong one, each answers 401 or 404 and reaches no store. Every dependency is a recording fake (`spy`), so a handler that ran would show up
 * as a call. A drift guard reads `src/mastra/index.ts` and `src/mastra/factory.ts` as text and fails on a route factory this file does not
 * build. No model, no network, no database: the Hono app answers in process.
 */
const TOKEN = "t".repeat(32);
const SRC = new URL("../src/", import.meta.url);

type Calls = { n: number; log: string[] };

/** A fake that is every store at once: any property is another fake, any call is recorded. `then` is absent so an awaited fake resolves. */
function spy(calls: Calls, name: string): never {
  const target = function () {};
  return new Proxy(target, {
    get: (_t, prop) => (prop === "then" || typeof prop === "symbol" ? undefined : spy(calls, `${name}.${prop}`)),
    apply: () => { calls.n++; calls.log.push(name); return spy(calls, `${name}()`); },
  }) as never;
}

/** One builder per route factory, keyed by the factory's name. Each gets fakes for every optional dependency, so every optional route is mounted. */
type Build = (s: (name: string) => never) => ApiRoute[];
const FACTORIES: Record<string, Build> = {
  createCapabilityMissRoutes: (s) => createCapabilityMissRoutes({ internalToken: TOKEN, store: s("capability") }),
  // DEPLOY_ENV=development opens the dev gate, so the identity check is what is probed.
  createRouterRoutes: (s) => createRouterRoutes({ internalToken: TOKEN, route: s("route"), env: { DEPLOY_ENV: "development" } }),
  createDigestRoutes: (s) => createDigestRoutes({ signin: s("signin"), projects: s("projects"), inbox: s("inbox"), monitor: s("monitor"), prefs: s("prefs"), internalToken: TOKEN }),
  createInboxRoutes: (s) => createInboxRoutes({ svc: s("svc"), internalToken: TOKEN, startExplore: s("startExplore") }),
  createMentionRoutes: (s) => createMentionRoutes({ reader: s("reader"), internalToken: TOKEN }),
  createMonitorRoutes: (s) => createMonitorRoutes({ store: s("store"), themes: s("themes"), obs: s("obs"), internalToken: TOKEN, clock: s("clock"), run: s("run") }),
  createOnboardingRoutes: (s) => createOnboardingRoutes(s("turnDeps"), TOKEN, s("workflow")),
  createPageWatchRoutes: (s) => createPageWatchRoutes({ deps: s("pageWatch"), internalToken: TOKEN }),
  createPrivacyRoutes: (s) => createPrivacyRoutes({ pool: s("pool"), internalToken: TOKEN, remove: s("remove"), exportData: s("exportData") }),
  createConsentRoutes: (s) => createConsentRoutes({ store: s("projects"), internalToken: TOKEN, now: s("now"), onConsented: s("onConsented") }),
  createProjectRoutes: (s) => createProjectRoutes({ store: s("projects"), internalToken: TOKEN }),
  createClassChangeRoutes: (s) => createClassChangeRoutes({ deps: s("classChange"), internalToken: TOKEN }),
  createFirstRunRoutes: (s) => createFirstRunRoutes({ firstRun: s("firstRun"), internalToken: TOKEN, confirmClass: s("confirmClass") }),
  createProjectSiteRoutes: (s) => createProjectSiteRoutes({ service: s("site"), internalToken: TOKEN }),
  createReportRoutes: (s) => createReportRoutes({ reports: s("reports"), ledger: s("ledger"), briefs: s("briefs"), start: s("start"), admit: s("admit"), entities: s("entities"), events: s("events"), watches: s("watches"), internalToken: TOKEN, now: s("now") }),
  createSeoRoutes: (s) => createSeoRoutes({
    gsc: s("gsc"), crawl: s("crawl"), internalToken: TOKEN, pullGsc: s("pullGsc"), refreshPrompts: s("refreshPrompts"), production: false, projectProperty: s("projectProperty"),
    crawlProject: s("crawlProject"), crawlerLogs: s("crawlerLogs"), runners: { match: s("match"), candidates: s("candidates"), leases: s("leases") }, now: s("now"), rankPrompts: s("rankPrompts"),
  }),
  createRunnerRoutes: (s) => createRunnerRoutes({ match: s("match"), candidates: s("candidates"), leases: s("leases") }, TOKEN),
  createSigninRoutes: (s) => createSigninRoutes({ store: s("signin"), projects: s("projects"), internalToken: TOKEN, now: s("now"), newToken: s("newToken"), newUserId: s("newUserId") }),
  // DEPLOY_ENV=development mounts the dev-only run lists too.
  createStudioRoutes: (s) => createStudioRoutes({ internalToken: TOKEN, schedules: s("schedules"), env: { DEPLOY_ENV: "development" }, readFile: s("readFile"), usage: s("usage"), runs: s("runs"), memory: s("memory") }),
  createTrafficRoutes: (s) => createTrafficRoutes({ internalToken: TOKEN, crawler: s("crawler"), ranges: {}, pullGa4: s("pullGa4") }),
  createClaimsRoute: (s) => [createClaimsRoute({ store: s("vis"), briefs: s("briefs"), ledger: s("ledger"), judge: s("judge"), internalToken: TOKEN, now: s("now") })],
  createGapListRoute: (s) => [createGapListRoute({ store: s("vis"), briefs: s("briefs"), internalToken: TOKEN, now: s("now") })],
  createVisibilityRoutes: (s) => createVisibilityRoutes({ store: s("vis"), briefs: s("briefs"), suggestPrompts: s("suggestPrompts"), internalToken: TOKEN, now: s("now") }),
  createVisibilityRunRoute: (s) => [createVisibilityRunRoute({ run: s("visRun"), internalToken: TOKEN, start: s("start") })],
};

/** Wrappers the server wires instead of a covered factory. Each must call the factory it names (checked below from its source). */
const ALIASES: Record<string, { factory: string; file: string }> = {
  createRealReportRoutes: { factory: "createReportRoutes", file: "report/real.ts" },
};

/** Routes that are public on purpose. Nothing else may be. */
const PUBLIC = new Set(["GET /health"]);

/** Requests that carry no valid internal token. The identity headers are set where a token is, so only the token is wrong. */
const ids = { "x-wisentry-user": "alice", "x-wisentry-project": "proj-alice" };
const BAD_AUTH: Array<{ name: string; headers: Record<string, string> }> = [
  { name: "no token", headers: {} },
  { name: "no token, identity headers only", headers: ids },
  { name: "empty bearer", headers: { authorization: "Bearer ", ...ids } },
  { name: "wrong token", headers: { authorization: `Bearer ${"w".repeat(32)}`, ...ids } },
  { name: "near-miss token", headers: { authorization: `Bearer ${TOKEN.slice(0, -1)}u`, ...ids } },
  { name: "short prefix of the token", headers: { authorization: `Bearer ${TOKEN.slice(0, 8)}`, ...ids } },
];

const pathFor = (p: string) => p.replace(/:[A-Za-z_]+/g, "x1");
const methodFor = (m: string) => (m === "ALL" ? "GET" : m);
const key = (r: Pick<ApiRoute, "method" | "path">) => `${r.method} ${r.path}`;

/** Every route the server mounts (Mastra's own config list), once per method and path, except the public allow-list. */
function mountedRoutes(mastra: Mastra): ApiRoute[] {
  const seen = new Set<string>();
  return (mastra.getServer()?.apiRoutes ?? []).filter((r) => !PUBLIC.has(key(r)) && !seen.has(key(r)) && !!seen.add(key(r)));
}

/** Sends every bad-auth request to every mounted route. A violation is a status outside `allowed`, or any recorded call. */
async function probe(mastra: Mastra, routes: ApiRoute[], calls: Calls, allowed: number[]): Promise<string[]> {
  const app = await createHonoServer(mastra, { tools: {}, isDev: false, studio: false });
  calls.n = 0; calls.log = [];
  const mounted = mountedRoutes(mastra);
  const out = routes.filter((r) => !mounted.some((m) => key(m) === key(r))).map((r) => `${key(r)}: not mounted`);
  for (const r of mounted) {
    const method = methodFor(r.method);
    for (const bad of BAD_AUTH) {
      const before = calls.n;
      const body = method === "GET" || method === "DELETE" ? {} : { body: JSON.stringify({ confirm: "proj-alice", version: "x" }) };
      const res = await app.request(pathFor(r.path), { method, headers: { "content-type": "application/json", ...bad.headers }, ...body });
      if (!allowed.includes(res.status)) out.push(`${key(r)} (${bad.name}): status ${res.status}`);
      if (calls.n > before) out.push(`${key(r)} (${bad.name}): reached ${calls.log.slice(before).join(", ")}`);
    }
  }
  return out;
}

/**
 * The core check. Builds the server the way `src/mastra/index.ts` does (internal-token auth and the access middleware, its store a fake too),
 * mounts `routes`, and sends every bad-auth request to every route. A violation is a status other than 401 or 404, or any recorded call.
 */
async function failClosedViolations(routes: ApiRoute[], calls: Calls): Promise<string[]> {
  const access = { store: spy(calls, "access:store"), siteService: spy(calls, "access:siteService"), onConsented: spy(calls, "access:onConsented"), autoCreate: true, devConsentUser: "dev-user" };
  return probe(buildMastra({ storage: new InMemoryStore() as never, model: mockModel("ok").model, internalToken: TOKEN, access, studio: { routes } }), routes, calls, [401, 404]);
}

/**
 * Defence in depth: the same requests with no Mastra auth in front, so only each handler's own identity check stands. A handler may answer
 * 401, 403 or 404 here; it must still reach nothing. This holds if `server.auth` is ever swapped (Cognito) or a route is marked public.
 */
async function handlerOnlyViolations(routes: ApiRoute[], calls: Calls): Promise<string[]> {
  return probe(new Mastra({ server: { apiRoutes: routes } }), routes, calls, [401, 403, 404]);
}

/** Route factory names used in a source text: `createXRoutes(` or `createXRoute(`, in imports or calls. */
function routeFactoriesIn(source: string): string[] {
  return [...new Set([...source.matchAll(/\b(create\w*Routes?)\b/g)].map((m) => m[1]))].sort();
}

/** Factories named in `sources` that this file neither builds nor maps through an alias. */
function uncoveredFactories(sources: string[]): string[] {
  return routeFactoriesIn(sources.join("\n")).filter((n) => !(n in FACTORIES) && !(n in ALIASES));
}

function buildAll(): { routes: ApiRoute[]; calls: Calls; perFactory: Record<string, number> } {
  const calls: Calls = { n: 0, log: [] };
  const perFactory: Record<string, number> = {};
  const routes = Object.entries(FACTORIES).flatMap(([name, build]) => {
    const r = build((n) => spy(calls, `${name}:${n}`));
    perFactory[name] = r.length;
    return r;
  });
  calls.n = 0; calls.log = []; // construction may read a clock or a lazy getter; only request-time calls count
  return { routes, calls, perFactory };
}

const read = (rel: string) => readFileSync(new URL(rel, SRC), "utf8");

describe("every custom route fails closed (founder chat step 11 prep)", () => {
  it("each covered factory builds at least one route", () => {
    const { perFactory } = buildAll();
    for (const [name, n] of Object.entries(perFactory)) expect(n, name).toBeGreaterThan(0);
  });

  it("without a valid internal token every route answers 401 or 404 and touches no store", async () => {
    const { routes, calls } = buildAll();
    expect(await failClosedViolations(routes, calls)).toEqual([]);
  }, 60_000);

  it("with no Mastra auth in front, each handler's own check still answers 401, 403 or 404 and touches no store", async () => {
    const { routes, calls } = buildAll();
    expect(await handlerOnlyViolations(routes, calls)).toEqual([]);
  }, 60_000);

  it("the check sees calls: with the real token and identity a route reaches its fake store", async () => {
    const { routes, calls } = buildAll();
    const app = await createHonoServer(buildMastra({ storage: new InMemoryStore() as never, model: mockModel("ok").model, internalToken: TOKEN, studio: { routes } }), { tools: {}, isDev: false, studio: false });
    const res = await app.request("/monitor/mentions", { headers: { authorization: `Bearer ${TOKEN}`, ...ids } });
    expect(res.status).not.toBe(401);
    expect(calls.log).toContain("createMentionRoutes:reader.recent");
  });

  it("negative case: a planted unguarded route makes both checks fail, and only on that route", async () => {
    for (const check of [failClosedViolations, handlerOnlyViolations]) {
      const { routes, calls } = buildAll();
      const store = spy(calls, "planted:store") as unknown as { read(): Promise<unknown> };
      const planted = registerApiRoute("/planted/open", { method: "GET", requiresAuth: false, handler: async (c) => { await store.read(); return c.json({ ok: true }); } });
      const v = await check([...routes, planted], calls);
      expect(v, check.name).toContain("GET /planted/open (no token): status 200");
      expect(v, check.name).toContain("GET /planted/open (no token): reached planted:store.read");
      expect(v.every((x) => x.startsWith("GET /planted/open")), check.name).toBe(true);
    }
  }, 120_000);
});

describe("drift guard: the server wires no route factory this file does not build", () => {
  it("finds the factories in mastra/index.ts and mastra/factory.ts (text only)", () => {
    const names = routeFactoriesIn(read("mastra/index.ts") + read("mastra/factory.ts"));
    expect(names.length).toBeGreaterThanOrEqual(20);
    expect(names).toContain("createMentionRoutes");
    expect(names).toContain("createConsentRoutes");
  });

  it("every factory registered in the server is covered", () => {
    expect(uncoveredFactories([read("mastra/index.ts"), read("mastra/factory.ts")])).toEqual([]);
  });

  it("every exported route factory under src is covered, wired or not", () => {
    const files: string[] = [];
    const walk = (dir: string) => { for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith(".ts")) files.push(p); } };
    walk(SRC.pathname);
    const exported = files.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/export (?:async )?function (create\w*Routes?)\b/g)].map((m) => m[1]));
    expect(exported.length).toBeGreaterThanOrEqual(20);
    expect(uncoveredFactories([exported.map((n) => `${n}(`).join("\n")])).toEqual([]);
  });

  it("each alias really builds its covered factory", () => {
    for (const [alias, { factory, file }] of Object.entries(ALIASES)) {
      const src = read(file);
      expect(src, alias).toMatch(new RegExp(`function ${alias}\\b`));
      expect(src, alias).toMatch(new RegExp(`\\b${factory}\\(`));
    }
  });

  it("negative case: a planted factory in the server source makes the guard fail", () => {
    const planted = `${read("mastra/index.ts")}\nconst extra = createPlantedRoutes({ internalToken: config.internalToken });\n`;
    expect(uncoveredFactories([planted])).toEqual(["createPlantedRoutes"]);
  });
});
