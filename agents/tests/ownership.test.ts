import { describe, expect, it } from "vitest";
import { CONSENT_VERSION, START_ROUTES, createAccessMiddleware, createConsentRoutes, ownerConsented } from "../src/projects/access";
import { memoryProjectStore } from "../src/projects/store";

const token = "t".repeat(32);
const mk = (over: Partial<Parameters<typeof createAccessMiddleware>[0]> = {}) => {
  const store = memoryProjectStore();
  const mw = createAccessMiddleware({ store, internalToken: token, autoCreate: true, studio: false, ...over });
  return { store, mw };
};
async function call(mw: ReturnType<typeof mk>["mw"], method: string, path: string, user?: string, project?: string, auth: string | undefined = `Bearer ${token}`) {
  const h = new Headers();
  if (auth) h.set("authorization", auth);
  if (user) h.set("x-wisentry-user", user);
  if (project) h.set("x-wisentry-project", project);
  let reached = false;
  const res = await mw({ req: { url: `http://agents${path}`, method, header: (n) => h.get(n) ?? undefined }, json: (b, s = 200) => Response.json(b, { status: s }) }, async () => { reached = true; });
  return { reached, status: res?.status, body: res ? await res.json() : undefined };
}

// Every route the agents server answers with a project in the headers.
const PROJECT_ROUTES: Array<[string, string]> = [
  ["POST", "/onboarding/turn"], ["GET", "/onboarding/state"], ["POST", "/onboarding/edit"],
  ["POST", "/reports"], ["GET", "/reports/rpt_x"], ["GET", "/reports/rpt_x/evidence"], ["POST", "/reports/rpt_x/feedback"],
  ["POST", "/traffic/ga4/pull"], ["POST", "/traffic/logs"], ["POST", "/visibility/run"], ["GET", "/visibility/overview"], ["POST", "/visibility/prompts"],
];

describe("project ownership", () => {
  it("a project that nobody owns is created for the first user in development, and that user keeps it", async () => {
    const { mw, store } = mk();
    expect((await call(mw, "GET", "/reports/rpt_x", "alice", "proj-a")).reached).toBe(true);
    expect(await store.owner("proj-a")).toBe("alice");
  });
  it.each(PROJECT_ROUTES)("user B gets 404 on %s %s of user A's project and the route is never reached", async (method, path) => {
    const { mw, store } = mk();
    await store.claim("proj-a", "alice");
    const r = await call(mw, method, path, "bob", "proj-a");
    expect(r).toMatchObject({ reached: false, status: 404, body: { error: "Not found" } });
  });
  it("in production an unknown project is not created: it looks like it does not exist", async () => {
    const { mw, store } = mk({ autoCreate: false });
    expect(await call(mw, "GET", "/reports/rpt_x", "alice", "proj-a")).toMatchObject({ reached: false, status: 404 });
    expect(await store.owner("proj-a")).toBeUndefined();
  });
  it("never creates a project for a magic-link user id: only /auth/redeem does, so a deleted founder's old session finds nothing (D3b)", async () => {
    const { mw, store } = mk();
    const U = "u_AAAAAAAAAAAAAAAAAAAAAA";
    expect(await call(mw, "GET", "/onboarding/state", U, `proj-${U}`)).toMatchObject({ reached: false, status: 404 });
    expect(await store.owner(`proj-${U}`)).toBeUndefined();
    await store.claim(`proj-${U}`, U); // what redeem does
    expect((await call(mw, "GET", "/onboarding/state", U, `proj-${U}`)).reached).toBe(true);
  });
  it("a request without the internal token is left to the route's own 403", async () => {
    const { mw } = mk();
    expect((await call(mw, "GET", "/reports/rpt_x", "alice", "proj-a", undefined)).reached).toBe(true);
    expect((await call(mw, "GET", "/reports/rpt_x", "alice", "proj-a", "Bearer wrong")).reached).toBe(true);
  });
  it("health needs nothing", async () => { expect((await call(mk().mw, "GET", "/health")).reached).toBe(true); });
});

describe("Mastra's built-in workflow routes (finding 67a)", () => {
  it.each(["/api/workflows/insightExplore/start-async", "/api/workflows/insightExplore/resume", "/api/tools/x/execute"])("%s answers 403 for the gateway token outside Studio", async (path) => {
    expect(await call(mk().mw, "POST", path, "alice", undefined)).toMatchObject({ reached: false, status: 403 });
  });
  it("Studio (development) may still use them, and the hello agent route is untouched", async () => {
    expect((await call(mk({ studio: true }).mw, "POST", "/api/workflows/insightExplore/start-async", "alice")).reached).toBe(true);
    expect((await call(mk().mw, "POST", "/api/agents/hello/generate", "alice")).reached).toBe(true);
  });
});

describe("review fixes (brick 8)", () => {
  it.each(["/api/%77orkflows/x/start-async", "/%61pi/workflows/x/start-async", "/report%73", "//reports", "/reports//x"])("an encoded or doubled path %s is refused before any route sees it", async (path) => {
    expect(await call(mk().mw, "POST", path, "alice", "proj-a")).toMatchObject({ reached: false, status: 400 });
  });
  it.each(["/api/observability/traces", "/api/logs", "/api/memory/threads", "/api/scores/run", "/api/agents/briefExtractor/generate", "/api/agents/hello/tools/x/execute", "/api/v1/responses", "/api/a2a/x"])("Mastra's built-in %s is closed to the gateway token outside Studio", async (path) => {
    expect(await call(mk().mw, "POST", path, "alice")).toMatchObject({ reached: false, status: 403 });
  });
  it("Studio keeps them, and the hello agent is the one built-in route the gateway may call", async () => {
    expect((await call(mk({ studio: true }).mw, "POST", "/api/observability/traces", "alice")).reached).toBe(true);
    expect((await call(mk().mw, "POST", "/api/agents/hello/generate", "alice")).reached).toBe(true);
    expect((await call(mk().mw, "GET", "/api/agents/hello/generate", "alice")).status).toBe(403);
  });
  it("the Search Console pull is consent-gated", () => {
    expect(START_ROUTES.some((r) => r.method === "POST" && r.path.test("/seo/gsc/pull"))).toBe(true);
  });
  it("seeding prompts and approving a paid run need consent too", async () => {
    const { mw } = mk();
    expect((await call(mw, "POST", "/visibility/seed", "alice", "proj-a")).status).toBe(403);
    expect((await call(mw, "POST", "/inbox/inb_abcdefghij0123456789/decide", "alice", "proj-a")).status).toBe(403);
    expect((await call(mw, "GET", "/inbox", "alice", "proj-a")).reached).toBe(true);
  });
});

describe("consent", () => {
  it.each(START_ROUTES.map((r) => [r.method, r.path.source.replace(/\\\//g, "/").replace(/^\^|\$$/g, "").replace("[^/]+", "inb_x")]))("%s %s answers 403 consent_required until the terms are accepted", async (method, path) => {
    const { mw, store } = mk();
    expect(await call(mw, method, path, "alice", "proj-a")).toMatchObject({ reached: false, status: 403, body: { error: "consent_required", version: CONSENT_VERSION } });
    await store.grantConsent("alice", "privacy", CONSENT_VERSION, new Date());
    expect((await call(mw, method, path, "alice", "proj-a")).reached).toBe(true);
  });
  it("reads and the consent page work without consent", async () => {
    const { mw } = mk();
    expect((await call(mw, "GET", "/reports/rpt_x", "alice", "proj-a")).reached).toBe(true);
    expect((await call(mw, "GET", "/consent", "alice")).reached).toBe(true);
  });
  it("an old version does not count, and a withdrawn consent stops new runs", async () => {
    const { mw, store } = mk();
    await store.grantConsent("alice", "privacy", "2020-01-01", new Date());
    expect((await call(mw, "POST", "/reports", "alice", "proj-a")).status).toBe(403);
    await store.grantConsent("alice", "privacy", CONSENT_VERSION, new Date());
    expect((await call(mw, "POST", "/reports", "alice", "proj-a")).reached).toBe(true);
    await store.withdrawConsent("alice", "privacy", new Date());
    expect((await call(mw, "POST", "/reports", "alice", "proj-a")).status).toBe(403);
  });
  it("the fixed dev user has accepted already, nobody else", async () => {
    const { mw } = mk({ devConsentUser: "dev-user" });
    expect((await call(mw, "POST", "/reports", "dev-user", "dev-project")).reached).toBe(true);
    expect((await call(mw, "POST", "/reports", "alice", "proj-a")).status).toBe(403);
  });
  it("the consent routes show the terms, refuse an old version, accept the current one and withdraw", async () => {
    const store = memoryProjectStore();
    const routes = createConsentRoutes({ store, internalToken: token }) as unknown as Array<{ path: string; method: string; handler: (c: unknown) => Promise<Response> }>;
    const run = async (method: string, body?: unknown) => {
      const h = new Headers({ authorization: `Bearer ${token}`, "x-wisentry-user": "alice" });
      const c = { req: { header: (n: string) => h.get(n) ?? undefined, json: async () => body }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
      const res = await routes.find((r) => r.method === method)!.handler(c);
      return { status: res.status, body: await res.json() };
    };
    expect(await run("GET")).toMatchObject({ status: 200, body: { accepted: false, version: CONSENT_VERSION, text: expect.stringContaining("PLACEHOLDER") } });
    expect((await run("POST", { version: "1999" })).status).toBe(400);
    expect((await run("POST", { version: CONSENT_VERSION })).body).toMatchObject({ accepted: true });
    expect((await run("GET")).body.accepted).toBe(true);
    expect((await run("DELETE")).body.accepted).toBe(false);
  });
});

describe("POST /projects/ensure (sign-up creates the founder's project)", () => {
  type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
  const call = async (store: ReturnType<typeof memoryProjectStore>, user: string | undefined, auth = `Bearer ${token}`) => {
    const { createProjectRoutes } = await import("../src/projects/access");
    const routes = createProjectRoutes({ store, internalToken: token }) as unknown as Route[];
    const h = new Headers({ authorization: auth, ...(user ? { "x-wisentry-user": user } : {}) });
    const res = await routes[0]!.handler({ req: { header: (n: string) => h.get(n) ?? undefined }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) });
    return { status: res.status, body: await res.json() };
  };
  const SUB = "11111111-2222-3333-4444-555555555555";
  it("creates proj-<user> owned by that user, and a second call returns the same project", async () => {
    const store = memoryProjectStore();
    expect(await call(store, SUB)).toEqual({ status: 200, body: { projectId: `proj-${SUB}` } });
    expect(await call(store, SUB)).toEqual({ status: 200, body: { projectId: `proj-${SUB}` } });
    expect(await store.owner(`proj-${SUB}`)).toBe(SUB);
  });
  it("never hands out a project another user owns, and needs the gateway identity", async () => {
    const store = memoryProjectStore(); await store.claim(`proj-${SUB}`, "someone-else");
    expect(await call(store, SUB)).toMatchObject({ status: 404 });
    expect((await call(store, undefined)).status).toBe(403);
    expect((await call(store, SUB, "Bearer wrong")).status).toBe(403);
    expect((await call(store, "u".repeat(62))).status).toBe(400); // proj- plus the id would not fit the 64-character identity rule
  });
  it("does not create a project for a magic-link user id (sign-in redeem does), so a deleted founder cannot bring theirs back (D3b)", async () => {
    const store = memoryProjectStore(), U = "u_AAAAAAAAAAAAAAAAAAAAAA";
    expect(await call(store, U)).toMatchObject({ status: 404 });
    expect(await store.owner(`proj-${U}`)).toBeUndefined();
    await store.claim(`proj-${U}`, U);
    expect(await call(store, U)).toEqual({ status: 200, body: { projectId: `proj-${U}` } });
  });
  it("the middleware lets it through without consent or a project header, and production owns only what sign-up created", async () => {
    const { store } = mk({ autoCreate: false });
    expect((await call(store, SUB)).status).toBe(200);
    const r = createAccessMiddleware({ store, internalToken: token, autoCreate: false, studio: false });
    let reached = false;
    const h = new Headers({ authorization: `Bearer ${token}`, "x-wisentry-user": SUB });
    await r({ req: { url: "http://agents/projects/ensure", method: "POST", header: (n) => h.get(n) ?? undefined }, json: (b, s = 200) => Response.json(b, { status: s }) }, async () => { reached = true; });
    expect(reached).toBe(true);
    const proj = `proj-${SUB}`;
    const h2 = new Headers({ authorization: `Bearer ${token}`, "x-wisentry-user": SUB, "x-wisentry-project": proj });
    expect(await store.owner(proj)).toBe(SUB);
    let reads = false;
    await r({ req: { url: "http://agents/reports/rpt_x", method: "GET", header: (n) => h2.get(n) ?? undefined }, json: (b, s = 200) => Response.json(b, { status: s }) }, async () => { reads = true; });
    expect(reads).toBe(true);
  });
});

// The consent check the first run uses (kick, class confirm and the status read): the same store read as the START_ROUTES gate, for the project's owner.
describe("ownerConsented", () => {
  const P = "proj-u1";
  it("is true only when the owner accepted the current version and has not withdrawn", async () => {
    const store = memoryProjectStore();
    const consented = ownerConsented(store);
    expect(await consented(P)).toBe(false); // no owner
    await store.claim(P, "u1");
    expect(await consented(P)).toBe(false); // no consent
    await store.grantConsent("u1", "privacy", "2020-01-01", new Date());
    expect(await consented(P)).toBe(false); // an older version reads as missing
    await store.grantConsent("u1", "privacy", CONSENT_VERSION, new Date());
    expect(await consented(P)).toBe(true);
    await store.withdrawConsent("u1", "privacy", new Date());
    expect(await consented(P)).toBe(false);
  });

  it("another user's consent does not count for the project", async () => {
    const store = memoryProjectStore();
    await store.claim(P, "u1");
    await store.grantConsent("u2", "privacy", CONSENT_VERSION, new Date());
    expect(await ownerConsented(store)(P)).toBe(false);
  });
});
