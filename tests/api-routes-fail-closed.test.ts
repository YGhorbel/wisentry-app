// @vitest-environment node
import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => {} }));

import { SESSION_COOKIE } from "@/server/auth/oidc";
import { signSession } from "@/server/auth/session-token";
import { optOutToken } from "@/server/digest/send";

/**
 * FC-S1: every route handler under src/app/api fails closed. For each exported handler, called the way Next calls it (Request plus a
 * `params` promise), with fakes only (global fetch is a recorder, nothing leaves the process):
 * 1. With no session it answers 401 or 404 and calls no store (the agents server, Mailpit or anything else behind fetch).
 * 2. A state-changing request (POST, PUT, PATCH, DELETE) without our Origin changes nothing, even with a valid session cookie.
 * 3. The project id comes only from the session: one sent by the browser in the query, the body or a header never reaches the store.
 * Public routes are on PUBLIC below, per method. A route.ts that ROUTES does not cover fails the drift guard.
 */

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
type Method = (typeof METHODS)[number];
const WRITES: readonly Method[] = ["POST", "PUT", "PATCH", "DELETE"];
type Handler = (request: Request, ctx: { params: Promise<Record<string, unknown>> }) => Promise<Response>;
type Mod = Record<string, unknown>;

const SITE = "http://localhost:3000";
const FOREIGN = "https://evil.example";
const AGENTS = "http://agents.test";
const MAILPIT = "http://mailpit.test";
const SECRET = "s".repeat(40);
const USER = "u_AAAAAAAAAAAAAAAAAAAAAA";
const PROJECT = `proj-${USER}`;
const ATTACKER = "proj-attacker0";
const ID20 = "a".repeat(20);

/** One request a route should answer. `segs` fills the dynamic segment; `reaches` means a signed-in same-site call must hit the store. */
type Case = { method: Method; segs?: string[]; query?: string; body?: unknown; form?: string; reaches?: true };
type Spec = { url: string; load: () => Promise<Mod>; param?: "path" | "action"; cases: Case[] };

/** Every route.ts under src/app/api, keyed by its folder below src/app/api. */
const ROUTES: Record<string, Spec> = {
  "agents/hello": { url: "/api/agents/hello", load: () => import("@/app/api/agents/hello/route"), cases: [{ method: "POST", body: { message: "hi" }, reaches: true }] },
  "auth/[action]": { url: "/api/auth", param: "action", load: () => import("@/app/api/auth/[action]/route"), cases: [
    { method: "POST", segs: ["logout"] }, { method: "POST", segs: ["magic"], form: "email=a%40example.com" }, { method: "POST", segs: ["verify"], form: `token=${"t".repeat(43)}` },
  ] },
  consent: { url: "/api/consent", load: () => import("@/app/api/consent/route"), cases: [
    { method: "GET", reaches: true }, { method: "POST", body: { version: "v1" }, reaches: true }, { method: "DELETE", reaches: true },
  ] },
  "digest/opt-out": { url: "/api/digest/opt-out", load: () => import("@/app/api/digest/opt-out/route"), cases: [{ method: "GET" }, { method: "POST" }] },
  "digest/send": { url: "/api/digest/send", load: () => import("@/app/api/digest/send/route"), cases: [{ method: "GET" }, { method: "POST", reaches: true }] },
  "inbox/[[...path]]": { url: "/api/inbox", param: "path", load: () => import("@/app/api/inbox/[[...path]]/route"), cases: [
    { method: "GET", reaches: true }, { method: "POST", segs: ["explore"], reaches: true },
    { method: "POST", segs: [`inb_${ID20}`, "decide"], body: { action: "approve" }, reaches: true },
  ] },
  "monitor/[[...path]]": { url: "/api/monitor", param: "path", load: () => import("@/app/api/monitor/[[...path]]/route"), cases: [
    { method: "GET", segs: ["themes"], reaches: true }, { method: "GET", segs: ["alerts"], reaches: true },
    { method: "GET", segs: ["mentions"], reaches: true }, { method: "POST", segs: ["run"], reaches: true },
  ] },
  "onboarding/edit": { url: "/api/onboarding/edit", load: () => import("@/app/api/onboarding/edit/route"), cases: [{ method: "POST", body: { edit: { field: "product", value: "x" } }, reaches: true }] },
  "onboarding/state": { url: "/api/onboarding/state", load: () => import("@/app/api/onboarding/state/route"), cases: [{ method: "GET", reaches: true }] },
  "onboarding/turn": { url: "/api/onboarding/turn", load: () => import("@/app/api/onboarding/turn/route"), cases: [{ method: "POST", body: { message: "hi" }, reaches: true }] },
  "projects/class": { url: "/api/projects/class", load: () => import("@/app/api/projects/class/route"), cases: [
    { method: "GET", reaches: true }, { method: "POST", body: { class: "b2c" }, reaches: true },
  ] },
  "projects/first-run": { url: "/api/projects/first-run", load: () => import("@/app/api/projects/first-run/route"), cases: [{ method: "GET", reaches: true }] },
  "projects/first-run/class": { url: "/api/projects/first-run/class", load: () => import("@/app/api/projects/first-run/class/route"), cases: [{ method: "POST", body: { class: "b2c" }, reaches: true }] },
  "projects/site": { url: "/api/projects/site", load: () => import("@/app/api/projects/site/route"), cases: [
    { method: "GET", reaches: true }, { method: "PUT", body: { siteUrl: "https://example.com" }, reaches: true },
  ] },
  "report/[[...path]]": { url: "/api/report", param: "path", load: () => import("@/app/api/report/[[...path]]/route"), cases: [
    { method: "POST", body: { insightRunIds: [`irun_${ID20}`] }, reaches: true }, { method: "GET", segs: [`rpt_${ID20}`], reaches: true },
    { method: "POST", segs: [`rpt_${ID20}`, "feedback"], body: { sectionId: "executive", value: "up" }, reaches: true },
  ] },
  "studio/ask": { url: "/api/studio/ask", load: () => import("@/app/api/studio/ask/route"), cases: [{ method: "POST", body: { text: "share of voice" }, reaches: true }] },
  "studio/[[...path]]": { url: "/api/studio", param: "path", load: () => import("@/app/api/studio/[[...path]]/route"), cases: [
    { method: "GET", segs: ["schedules"], reaches: true }, { method: "GET", segs: ["runs"], reaches: true },
  ] },
  "visibility/run": { url: "/api/visibility/run", load: () => import("@/app/api/visibility/run/route"), cases: [{ method: "POST", reaches: true }] },
};

/**
 * The public allowlist, per method. Nothing else may answer without a session.
 * - auth/[action]: sign-in itself (login, callback, magic, verify, logout). Its POSTs check our Origin, tested below.
 * - digest/opt-out: the digest's opt-out link, gated by a signed per-user token instead of a session (mail clients have no cookie).
 * - digest/send GET: the dev-only page with the "Send now" button; it changes nothing. POST needs a session.
 * consent is NOT public: reading src/server/agents/consent.ts shows every method needs `requestSession` (checked by the no-session test).
 */
const PUBLIC: Record<string, readonly Method[]> = {
  "auth/[action]": ["GET", "POST"],
  "digest/opt-out": ["GET", "POST"],
  "digest/send": ["GET"],
};
/** State-changing methods that may arrive without our Origin, and why. Each is tested for its own gate instead. */
const ORIGIN_EXEMPT: Record<string, { methods: readonly Method[]; why: string }> = {
  "digest/opt-out": { methods: ["POST"], why: "RFC 8058 one-click: the mail client POSTs with no Origin of ours; the signed token is the gate" },
};

// ---- environments (process.env is what the route files read) ----
type Env = Record<string, string | undefined>;
const BASE: Env = { AGENTS_URL: AGENTS, MASTRA_INTERNAL_TOKEN: "t".repeat(32) };
const MAGIC: Env = { ...BASE, DEPLOY_ENV: "development", AUTH_SESSION_SECRET: SECRET, AUTH_SITE_URL: SITE, MAILPIT_URL: MAILPIT, DASHBOARD_SOURCE: "live" };
const COGNITO: Env = {
  ...BASE, DEPLOY_ENV: "production", COGNITO_ISSUER: "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Test", COGNITO_CLIENT_ID: "client",
  COGNITO_DOMAIN: "https://auth.example.com", COGNITO_REDIRECT_URI: `${SITE}/api/auth/callback`,
};
/** Development without sign-in: the fixed dev session (session.ts). */
const DEV: Env = { ...BASE, DEPLOY_ENV: "development" };
const KEYS = [...new Set([...Object.keys(MAGIC), ...Object.keys(COGNITO), "DEV_PROJECT_ID", "NEXT_PUBLIC_SITE_URL", "AUTH_MAIL_FROM"])];
const setEnv = (e: Env) => { for (const k of KEYS) vi.stubEnv(k, e[k]); };

// ---- the fake store: global fetch records every call; nothing leaves the process ----
type Call = { url: string; method: string; headers: Record<string, string>; body: string };
let calls: Call[] = [];
let sessionActive = true;
const SESSION_CHECK = `${AGENTS}/auth/session`;
/** Every call except the read-only session check (POST /auth/session, D3b). */
const storeCalls = () => calls.filter((c) => c.url !== SESSION_CHECK);

beforeEach(() => {
  calls = [];
  sessionActive = true;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, method: init?.method ?? "GET", headers: Object.fromEntries(new Headers(init?.headers).entries()), body: typeof init?.body === "string" ? init.body : "" });
    return url === SESSION_CHECK ? Response.json({ active: sessionActive }) : Response.json({});
  }));
  for (const m of ["info", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

// ---- requests, built the way Next hands them to a route handler ----
type Opts = { origin?: string | null; cookie?: string; headers?: Record<string, string>; inject?: boolean };
const isPublic = (name: string, m: Method) => (PUBLIC[name] ?? []).includes(m);
const exported = (mod: Mod) => METHODS.filter((m) => typeof mod[m] === "function");
/** A fresh copy of the route, so the module-level rate limiters of an earlier request never answer 429 in place of the code under test. */
async function load(spec: Spec): Promise<Mod> { vi.resetModules(); return spec.load(); }

function build(spec: Spec, c: Case, o: Opts): { request: Request; ctx: { params: Promise<Record<string, unknown>> } } {
  const segs = c.segs ?? [];
  const params = spec.param === "path" ? { path: segs.length ? segs : undefined } : spec.param === "action" ? { action: segs[0] ?? "login" } : {};
  const q = new URLSearchParams(c.query ?? "");
  if (o.inject) for (const k of ["projectId", "project_id", "project"]) q.set(k, ATTACKER);
  const path = [spec.url, ...segs].join("/") + (q.size ? `?${q}` : "");
  const headers = new Headers(o.headers);
  if (o.origin !== null) headers.set("origin", o.origin ?? SITE);
  if (o.cookie) headers.set("cookie", o.cookie);
  let body: string | undefined;
  if (c.method !== "GET" && c.method !== "HEAD") {
    if (c.form !== undefined) { headers.set("content-type", "application/x-www-form-urlencoded"); body = c.form + (o.inject ? `&projectId=${ATTACKER}` : ""); }
    else {
      const b = c.body ?? {};
      headers.set("content-type", "application/json");
      body = JSON.stringify(o.inject && typeof b === "object" && b !== null ? { ...b, projectId: ATTACKER } : b);
    }
  }
  return { request: new Request(`${SITE}${path}`, { method: c.method, headers, body }), ctx: { params: Promise.resolve(params) } };
}
async function call(mod: Mod, spec: Spec, c: Case, o: Opts = {}): Promise<Response> {
  const { request, ctx } = build(spec, c, o);
  return (mod[c.method] as Handler)(request, ctx);
}
/** Every case of the route plus one plain request per exported method, so a method without a case is still exercised. */
const requestsFor = (spec: Spec, mod: Mod): Case[] => [...spec.cases, ...exported(mod).map((method) => ({ method, segs: spec.param === "action" ? ["login"] : undefined }))]
  .filter((c) => typeof mod[c.method] === "function");

const cookieFor = async (secret = SECRET) => `${SESSION_COOKIE}=${await signSession(USER, secret)}`;
const NAMES = Object.keys(ROUTES).sort();
const label = (name: string, c: Case) => `${c.method} ${[ROUTES[name]!.url, ...(c.segs ?? [])].join("/")}`;

describe("drift guard: every route.ts under src/app/api is covered", () => {
  const root = join(process.cwd(), "src", "app", "api");
  const found = (readdirSync(root, { recursive: true }) as string[])
    .filter((f) => /(^|[\\/])route\.(ts|tsx|js|mjs)$/.test(f))
    .map((f) => relative(root, join(root, f, "..")).split(sep).join("/"))
    .sort();

  it("ROUTES lists exactly the route files on disk", () => {
    expect(found.length).toBeGreaterThan(0);
    expect(NAMES).toEqual(found);
  });

  it("the public allowlist is the three known routes, each with methods it exports", async () => {
    expect(Object.keys(PUBLIC).sort()).toEqual(["auth/[action]", "digest/opt-out", "digest/send"]);
    for (const [name, methods] of Object.entries(PUBLIC)) {
      const mod = await ROUTES[name]!.load();
      for (const m of methods) expect(exported(mod), name).toContain(m);
    }
  });

  it.each(NAMES)("%s exports only HTTP handlers or Next segment config", async (name) => {
    const mod = await ROUTES[name]!.load();
    expect(exported(mod).length, name).toBeGreaterThan(0);
    const config = ["dynamic", "dynamicParams", "revalidate", "fetchCache", "runtime", "preferredRegion", "maxDuration", "generateStaticParams"];
    for (const k of Object.keys(mod)) expect([...METHODS, ...config], `${name} exports ${k}`).toContain(k);
  });
});

describe("1. no session: 401 or 404, and no store call", () => {
  const scenarios: { id: string; env: Env; cookie?: () => Promise<string>; active?: boolean }[] = [
    { id: "production, no sign-in configured", env: { ...BASE, DEPLOY_ENV: "production" } },
    { id: "DEPLOY_ENV unset (not development)", env: { ...BASE } },
    { id: "magic link, no cookie", env: MAGIC },
    { id: "magic link, cookie signed with another secret", env: MAGIC, cookie: () => cookieFor("x".repeat(40)) },
    { id: "magic link, valid cookie but the project is gone (D3b)", env: MAGIC, cookie: () => cookieFor(), active: false },
    { id: "Cognito, no cookie", env: COGNITO },
    { id: "Cognito, a cookie that is not a token", env: COGNITO, cookie: async () => `${SESSION_COOKIE}=not-a-token` },
  ];

  it.each(NAMES)("%s", async (name) => {
    const spec = ROUTES[name]!;
    let checked = 0;
    for (const s of scenarios) {
      setEnv(s.env);
      const mod = await load(spec);
      for (const c of requestsFor(spec, mod).filter((c) => !isPublic(name, c.method))) {
        calls = [];
        sessionActive = s.active ?? true;
        const res = await call(mod, spec, c, { cookie: s.cookie ? await s.cookie() : undefined });
        expect([401, 404], `${label(name, c)} [${s.id}] answered ${res.status}`).toContain(res.status);
        expect(storeCalls(), `${label(name, c)} [${s.id}] called the store`).toEqual([]);
        checked++;
      }
    }
    if (Object.keys(PUBLIC).includes(name) && PUBLIC[name]!.length >= exported(await spec.load()).length) expect(checked).toBe(0);
    else expect(checked).toBeGreaterThan(0);
  });
});

describe("2. a state-changing request without our Origin changes nothing", () => {
  const origins: { id: string; origin: string | null }[] = [
    { id: "no Origin", origin: null }, { id: "a foreign Origin", origin: FOREIGN }, { id: "Origin null", origin: "null" },
    { id: "our host on another scheme", origin: "https://localhost:3000" },
  ];
  const writesOf = (name: string, spec: Spec, mod: Mod) =>
    requestsFor(spec, mod).filter((c) => WRITES.includes(c.method) && !(ORIGIN_EXEMPT[name]?.methods ?? []).includes(c.method));

  it.each(NAMES)("%s (magic link, valid session cookie)", async (name) => {
    const spec = ROUTES[name]!;
    setEnv(MAGIC);
    const cookie = await cookieFor();
    const mod = await load(spec);
    for (const c of writesOf(name, spec, mod)) {
      for (const o of origins) {
        calls = [];
        const res = await call(mod, spec, c, { origin: o.origin, cookie });
        expect(res.status, `${label(name, c)} [${o.id}]`).toBeGreaterThanOrEqual(400);
        expect(storeCalls(), `${label(name, c)} [${o.id}] called the store`).toEqual([]);
      }
    }
  });

  it.each(NAMES.filter((n) => n !== "auth/[action]" && !isPublic(n, "POST")))("%s (Cognito: Origin is checked before the cookie)", async (name) => {
    const spec = ROUTES[name]!;
    setEnv(COGNITO);
    const mod = await load(spec);
    for (const c of writesOf(name, spec, mod)) {
      calls = [];
      await call(mod, spec, c, { origin: FOREIGN, cookie: `${SESSION_COOKIE}=x` });
      expect(calls, `${label(name, c)} touched the network`).toEqual([]);
    }
  });

  it("control: the same signed-in request from our Origin does reach the store", async () => {
    setEnv(MAGIC);
    const spec = ROUTES.consent!;
    const mod = await load(spec);
    await call(mod, spec, { method: "POST", body: { version: "v1" } }, { cookie: await cookieFor() });
    expect(storeCalls().map((c) => c.url)).toEqual([`${AGENTS}/consent`]);
  });

  /**
   * KNOWN GAP, fix in a separate PR (src/server/agents/request-session.ts): in development WITHOUT sign-in configured, `requestSession` returns the
   * fixed dev session before the Origin check, so any site the developer visits can POST to localhost and change the dev project. `it.fails` keeps
   * this visible: when the gap is fixed this case starts failing, and `.fails` should then be removed.
   */
  it.fails("KNOWN GAP: under the fixed dev session (development, no sign-in) a foreign Origin still changes nothing", async () => {
    setEnv(DEV);
    const leaked: string[] = [];
    for (const name of NAMES) {
      const spec = ROUTES[name]!;
      const mod = await load(spec);
      for (const c of writesOf(name, spec, mod)) {
        calls = [];
        await call(mod, spec, c, { origin: FOREIGN });
        if (storeCalls().length) leaked.push(label(name, c));
      }
    }
    expect(leaked).toEqual([]);
  });

  it("digest/opt-out POST (Origin-exempt) changes nothing without a valid signed token", async () => {
    setEnv(MAGIC);
    const spec = ROUTES["digest/opt-out"]!;
    const mod = await load(spec);
    const tokens = ["", `u=${USER}`, `u=${USER}&t=1.${"A".repeat(43)}`, `u=${USER}&t=${optOutToken("x".repeat(40), USER)}`, `u=${USER}&t=${optOutToken(SECRET, USER, Date.now() - 100 * 86_400_000)}`];
    for (const query of tokens) {
      calls = [];
      const res = await call(mod, spec, { method: "POST", query }, { origin: FOREIGN });
      expect(res.status, query).toBe(400);
      expect(storeCalls(), query).toEqual([]);
    }
    calls = [];
    await call(mod, spec, { method: "GET", query: `u=${USER}&t=${optOutToken(SECRET, USER)}` }, { origin: null });
    expect(storeCalls(), "GET only confirms").toEqual([]);
  });

  it("auth/[action] POSTs from a foreign Origin are refused (403) in both sign-in modes", async () => {
    const spec = ROUTES["auth/[action]"]!;
    for (const env of [MAGIC, COGNITO]) {
      setEnv(env);
      const mod = await load(spec);
      for (const c of spec.cases) {
        calls = [];
        const res = await call(mod, spec, c, { origin: FOREIGN });
        expect([403, 404], label("auth/[action]", c)).toContain(res.status);
        expect(storeCalls()).toEqual([]);
      }
    }
  });
});

describe("3. the project id comes only from the session", () => {
  const spoof = { "x-wisentry-project": ATTACKER, "x-wisentry-user": "u_ZZZZZZZZZZZZZZZZZZZZZZ", "x-project-id": ATTACKER };
  /** Every store call carries the session's ids or none, and nothing the browser sent as a project. */
  const expectSessionIdsOnly = (where: string) => {
    for (const c of storeCalls()) {
      if ("x-wisentry-project" in c.headers) expect(c.headers["x-wisentry-project"], where).toBe(PROJECT);
      if ("x-wisentry-user" in c.headers) expect(c.headers["x-wisentry-user"], where).toBe(USER);
      expect(c.url, where).not.toContain("attacker");
      expect(c.body, where).not.toContain("attacker");
      expect(JSON.stringify(c.headers), where).not.toContain("attacker");
    }
  };

  it.each(NAMES.filter((n) => n !== "auth/[action]"))("%s", async (name) => {
    const spec = ROUTES[name]!;
    setEnv(MAGIC);
    const cookie = await cookieFor();
    for (const c of spec.cases.filter((c) => !isPublic(name, c.method))) {
      // Spoofed identity headers on an otherwise valid request: it must still reach the store, with the session's ids.
      let mod = await load(spec);
      calls = [];
      await call(mod, spec, c, { cookie, headers: spoof });
      if (c.reaches) expect(storeCalls().length, `${label(name, c)} never reached the store`).toBeGreaterThan(0);
      if (c.reaches) expect(storeCalls().some((s) => s.url.startsWith(AGENTS)), label(name, c)).toBe(true);
      expectSessionIdsOnly(`${label(name, c)} [headers]`);
      // A project id in the query and the body as well: refused or ignored, never forwarded.
      mod = await load(spec);
      calls = [];
      await call(mod, spec, c, { cookie, headers: spoof, inject: true });
      expectSessionIdsOnly(`${label(name, c)} [query+body]`);
    }
  });

  it("digest/opt-out acts on proj-<signed user id> only, whatever project the link adds", async () => {
    setEnv(MAGIC);
    const spec = ROUTES["digest/opt-out"]!;
    const mod = await load(spec);
    await call(mod, spec, { method: "POST", query: `u=${USER}&t=${optOutToken(SECRET, USER)}` }, { origin: null, headers: spoof, inject: true });
    expect(storeCalls().map((c) => c.url)).toEqual([`${AGENTS}/digest/opt-out`]);
    expectSessionIdsOnly("digest/opt-out");
  });
});
