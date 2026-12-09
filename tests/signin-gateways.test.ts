// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sampleSource } from "@/lib/dashboard/source/sample";
import { handleConsent } from "@/server/agents/consent";
import { handleHello } from "@/server/agents/hello";
import { handleInbox } from "@/server/agents/inbox";
import { handleMonitor } from "@/server/agents/monitor";
import { handleState } from "@/server/agents/onboarding";
import { handleProjectSite } from "@/server/agents/project-site";
import { handleReport } from "@/server/agents/report";
import { handleStudio } from "@/server/agents/studio";
import { SESSION_COOKIE } from "@/server/auth/oidc";
import { signSession } from "@/server/auth/session-token";
import { handleAsk } from "@/server/studio/ask";
import { pageGate } from "@/server/auth/page-gate";

const SECRET = "s".repeat(40);
const env = { DEPLOY_ENV: "development", AUTH_SESSION_SECRET: SECRET, AUTH_SITE_URL: "http://localhost:3000", AGENTS_URL: "http://agents", MASTRA_INTERNAL_TOKEN: "t".repeat(32) };
const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
// The session check (POST /auth/session) goes through the global fetch; the gateways' own calls through their fetchFn. `deleted` holds founders whose project is gone.
const deleted = new Set<string>();
beforeEach(() => { deleted.clear(); vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init?: RequestInit) => Response.json({ active: !deleted.has(JSON.parse(String(init?.body)).userId) }))); });
afterEach(() => vi.unstubAllGlobals());
const noLimit = { hit: () => true } as never;
const A = "u_AAAAAAAAAAAAAAAAAAAAAA", B = "u_BBBBBBBBBBBBBBBBBBBBBB";
const cookieFor = async (u: string) => `${SESSION_COOKIE}=${await signSession(u, SECRET)}`;

describe("gateways once magic-link sign-in is on (D3)", () => {
  it("answer 401 with no session, and never fall back to the dev session", async () => {
    const fetchFn = vi.fn(async () => Response.json({ rows: [] }));
    const d = { env, config, fetchFn: fetchFn as never, limiter: noLimit, readLimiter: noLimit, writeLimiter: noLimit };
    const get = (path: string) => new Request(`http://localhost:3000${path}`);
    const post = (path: string) => new Request(`http://localhost:3000${path}`, { method: "POST", headers: { origin: "http://localhost:3000", "content-type": "application/json" }, body: "{}" });
    const answers = [
      await handleStudio(get("/api/studio/schedules"), ["schedules"], d),
      await handleMonitor(get("/api/monitor/feeds"), ["feeds"], d),
      await handleReport(get("/api/report/x"), ["x"], d),
      await handleConsent(post("/api/consent"), d),
      await handleProjectSite(get("/api/projects/site"), d),
      await handleState(get("/api/onboarding/state"), d),
      await handleAsk(post("/api/studio/ask"), { env, sourceFor: () => sampleSource, limiter: noLimit }),
      await handleHello(post("/api/agents/hello"), d),
      await handleInbox(get("/api/inbox"), [], d),
    ];
    for (const r of answers) { expect(r.status).toBe(401); expect(await r.json()).toEqual({ error: "Sign in required" }); }
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("send each founder's own user and project upstream, so one cannot read another's", async () => {
    const fetchFn = vi.fn(async () => Response.json({ rows: [] }));
    const d = { env, config, fetchFn: fetchFn as never, limiter: noLimit };
    for (const u of [A, B]) {
      const r = await handleStudio(new Request("http://localhost:3000/api/studio/schedules", { headers: { cookie: await cookieFor(u), "x-wisentry-project": `proj-${A}` } }), ["schedules"], d);
      expect(r.status).toBe(200);
    }
    const calls = fetchFn.mock.calls as unknown as Array<[string, { headers: Record<string, string> }]>;
    expect(calls.map((c) => [c[1].headers["x-wisentry-user"], c[1].headers["x-wisentry-project"]])).toEqual([[A, `proj-${A}`], [B, `proj-${B}`]]);
  });
  it("hello sends the signed-in founder upstream, not the dev user (D3b)", async () => {
    const fetchFn = vi.fn(async () => Response.json({ text: "Hi" }));
    const r = await handleHello(new Request("http://localhost:3000/api/agents/hello", { method: "POST", headers: { origin: "http://localhost:3000", cookie: await cookieFor(A), "content-type": "application/json" }, body: JSON.stringify({ message: "hello" }) }), { env, config, fetchFn: fetchFn as never });
    expect(r.status).toBe(200);
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, { headers: HeadersInit }];
    expect(new Headers(init.headers).get("x-wisentry-user")).toBe(A);
  });
  it("refuse a founder whose project was deleted on the very next call, and send nothing upstream (D3b)", async () => {
    const fetchFn = vi.fn(async () => Response.json({ rows: [] }));
    const d = { env, config, fetchFn: fetchFn as never, limiter: noLimit, readLimiter: noLimit, writeLimiter: noLimit };
    const cookie = await cookieFor(A);
    const get = (path: string) => new Request(`http://localhost:3000${path}`, { headers: { cookie } });
    const post = (path: string, body = "{}") => new Request(`http://localhost:3000${path}`, { method: "POST", headers: { cookie, origin: "http://localhost:3000", "content-type": "application/json" }, body });
    expect((await handleStudio(get("/api/studio/schedules"), ["schedules"], d)).status).toBe(200);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    deleted.add(A);
    const answers = [
      await handleStudio(get("/api/studio/schedules"), ["schedules"], d),
      await handleMonitor(get("/api/monitor/feeds"), ["feeds"], d),
      await handleReport(get("/api/report/x"), ["x"], d),
      await handleConsent(post("/api/consent"), d),
      await handleProjectSite(get("/api/projects/site"), d),
      await handleState(get("/api/onboarding/state"), d),
      await handleAsk(post("/api/studio/ask", JSON.stringify({ text: "Chart my share of voice" })), { env, sourceFor: () => sampleSource, limiter: noLimit }),
      await handleHello(post("/api/agents/hello", JSON.stringify({ message: "hello" })), d),
      await handleInbox(get("/api/inbox"), [], d),
    ];
    for (const r of answers) expect(r.status).toBe(401);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
  it("hello and inbox stay hidden (404) without sign-in outside development", async () => {
    const prod = { DEPLOY_ENV: "production" };
    expect((await handleHello(new Request("http://x/api/agents/hello", { method: "POST", body: JSON.stringify({ message: "hi" }) }), { env: prod, config })).status).toBe(404);
    expect((await handleInbox(new Request("http://x/api/inbox"), [], { env: prod, config })).status).toBe(404);
  });
  it("ask works for a signed-in founder (no longer development only)", async () => {
    const r = await handleAsk(new Request("http://localhost:3000/api/studio/ask", { method: "POST", headers: { origin: "http://localhost:3000", cookie: await cookieFor(A), "content-type": "application/json" }, body: JSON.stringify({ text: "Chart my share of voice" }) }), { env, sourceFor: () => sampleSource, limiter: noLimit });
    expect(r.status).toBe(200);
  });
});

describe("page gate (src/proxy.ts)", () => {
  const page = (path: string, cookie?: string) => new Request(`http://localhost:3000${path}`, { headers: cookie ? { cookie } : {} });
  it("sends a visitor without a session to sign in, and lets a signed-in founder through", async () => {
    for (const p of ["/studio", "/studio/runs", "/onboarding"]) {
      const r = await pageGate(page(p), env);
      expect(r?.status).toBe(307);
      expect(r?.headers.get("location")).toBe(`http://localhost:3000/signin?next=${encodeURIComponent(p)}`);
    }
    expect(await pageGate(page("/studio/runs", await cookieFor(A)), env)).toBeNull();
    expect(await pageGate(page("/studio", `${SESSION_COOKIE}=forged`), env)).not.toBeNull();
  });
  it("sends a founder whose project was deleted back to sign in on the next page, and shows them /signin (D3b)", async () => {
    const cookie = await cookieFor(A);
    expect(await pageGate(page("/studio", cookie), env)).toBeNull();
    deleted.add(A);
    const r = await pageGate(page("/studio", cookie), env);
    expect(r?.status).toBe(307);
    expect(r?.headers.get("location")).toBe(`http://localhost:3000/signin?next=${encodeURIComponent("/studio")}`);
    expect(await pageGate(page("/signin", cookie), env)).toBeNull();
  });
  it("shows /signin only under magic-link sign-in, and moves a signed-in founder on", async () => {
    expect(await pageGate(page("/signin"), env)).toBeNull();
    expect(await pageGate(page("/signin/verify"), env)).toBeNull();
    expect((await pageGate(page("/signin?next=/onboarding", await cookieFor(A)), env))?.headers.get("location")).toBe("http://localhost:3000/onboarding");
    for (const e of [{ DEPLOY_ENV: "development" }, { DEPLOY_ENV: "production" }, {}]) expect((await pageGate(page("/signin"), e))?.status).toBe(404);
  });
  it("changes nothing without sign-in: the dev session in development, the pages' own gates elsewhere", async () => {
    for (const e of [{ DEPLOY_ENV: "development" }, { DEPLOY_ENV: "production" }, {}]) {
      expect(await pageGate(page("/studio"), e)).toBeNull();
      expect(await pageGate(page("/onboarding"), e)).toBeNull();
    }
  });
});
