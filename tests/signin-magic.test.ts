// @vitest-environment node
import { SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestSession } from "@/server/agents/request-session";
import { getCurrentUser, unauthenticated } from "@/server/auth/current-user";
import { handleMagic, safeNext } from "@/server/auth/magic";
import { logSender, mailpitSender, parseFrom, senderFor, type Mail } from "@/server/auth/mailer";
import { authMode, readMagicConfig, signInConfigured } from "@/server/auth/mode";
import { SESSION_COOKIE, readCookie } from "@/server/auth/oidc";
import { MAGIC_SESSION_MAX_AGE_S, signSession, verifySession } from "@/server/auth/session-token";

const SECRET = "s".repeat(40);
const env = { DEPLOY_ENV: "development", AUTH_SESSION_SECRET: SECRET, AUTH_SITE_URL: "http://localhost:3000", MAILPIT_URL: "http://mailpit:8025" };
const cognito = { COGNITO_ISSUER: "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_AbCdEf123", COGNITO_CLIENT_ID: "c", COGNITO_DOMAIN: "https://x.auth.us-east-1.amazoncognito.com", COGNITO_REDIRECT_URI: "https://wisentry.us/api/auth/callback" };
const USER = "u_AAAAAAAAAAAAAAAAAAAAAA";
const TOKEN = "T".repeat(43);
const agents = { baseUrl: "http://agents:4111", token: "i".repeat(32), timeoutMs: 1000 };

afterEach(() => vi.restoreAllMocks());

describe("sign-in mode", () => {
  it("magic link only in development with a session secret; Cognito wins; production never gets magic or the dev session", () => {
    expect(authMode(env)).toBe("magic");
    expect(authMode({ ...env, ...cognito })).toBe("cognito");
    expect(authMode({ DEPLOY_ENV: "development" })).toBe("dev");
    expect(authMode({ ...env, DEPLOY_ENV: "production" })).toBe("none");
    expect(authMode({ DEPLOY_ENV: "production" })).toBe("none");
    expect(authMode({})).toBe("none");
    expect(signInConfigured(env)).toBe(true); expect(signInConfigured({ DEPLOY_ENV: "development" })).toBe(false);
  });
  it("refuses a short secret or a site address that is not https or localhost, and fails closed", () => {
    expect(() => readMagicConfig({ ...env, AUTH_SESSION_SECRET: "short" })).toThrow();
    expect(() => readMagicConfig({ ...env, AUTH_SITE_URL: "http://evil.example" })).toThrow();
    expect(() => readMagicConfig({ ...env, AUTH_SITE_URL: undefined })).toThrow();
    expect(() => readMagicConfig({ ...env, MAILPIT_URL: "ftp://x" })).toThrow();
    expect(authMode({ ...env, AUTH_SESSION_SECRET: "short" })).toBe("none");
    expect(readMagicConfig({ ...env, AUTH_SITE_URL: "https://dev.wisentry.test/" })).toMatchObject({ siteOrigin: "https://dev.wisentry.test", secureCookies: true });
    expect(readMagicConfig(env)).toMatchObject({ siteOrigin: "http://localhost:3000", secureCookies: false, mailpitUrl: "http://mailpit:8025" });
  });
});

describe("session token", () => {
  it("round-trips a user id and refuses forged, expired, other-algorithm or odd-shaped tokens", async () => {
    const now = new Date("2026-11-19T10:00:00Z");
    const t = await signSession(USER, SECRET, now);
    expect(await verifySession(t, SECRET, now)).toEqual({ userId: USER });
    expect(await verifySession(t, "x".repeat(40), now)).toBeNull();
    expect(await verifySession(t, SECRET, new Date(now.getTime() + (MAGIC_SESSION_MAX_AGE_S + 60) * 1000))).toBeNull();
    expect(await verifySession(`${t}x`, SECRET, now)).toBeNull();
    expect(await verifySession("", SECRET, now)).toBeNull();
    const k = new TextEncoder().encode(SECRET);
    const odd = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject("dev-user").setIssuer("wisentry-web").setAudience("wisentry-founder").setIssuedAt().setExpirationTime("1h").sign(k);
    expect(await verifySession(odd, SECRET)).toBeNull();
    const hs512 = await new SignJWT({}).setProtectedHeader({ alg: "HS512" }).setSubject(USER).setIssuer("wisentry-web").setAudience("wisentry-founder").setIssuedAt().setExpirationTime("1h").sign(new TextEncoder().encode(SECRET.repeat(2)));
    expect(await verifySession(hs512, SECRET.repeat(2))).toBeNull();
    await expect(signSession("dev-user", SECRET)).rejects.toThrow();
  });
});

describe("mail sender", () => {
  it("posts to Mailpit's send API and keeps the address out of errors", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const ok = vi.fn(async (url: string | URL | Request, init?: RequestInit) => { calls.push({ url: String(url), body: JSON.parse(String(init?.body)) }); return new Response('{"ID":"x"}', { status: 200 }); });
    await mailpitSender({ baseUrl: "http://mailpit:8025", from: "Wisentry <signin@wisentry.local>", fetchFn: ok as never }).send({ to: "a@example.test", subject: "S", text: "T" });
    expect(calls[0].url).toBe("http://mailpit:8025/api/v1/send");
    expect(calls[0].body).toEqual({ From: { Email: "signin@wisentry.local", Name: "Wisentry" }, To: [{ Email: "a@example.test", Name: "" }], Subject: "S", Text: "T" });
    const bad = (async () => new Response("no", { status: 500 })) as never;
    await expect(mailpitSender({ baseUrl: "http://m", from: "x@y.z", fetchFn: bad }).send({ to: "a@example.test", subject: "S", text: "T" })).rejects.toThrow(/^mail service returned 500$/);
    expect(parseFrom("x@y.z")).toEqual({ Email: "x@y.z", Name: "" });
  });
  it("logs only that it would send when no mail service is set", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    expect(senderFor({ ...env, MAILPIT_URL: undefined })).toBe(logSender);
    await logSender.send({ to: "a@example.test", subject: "S", text: "secret-link" });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/a@example\.test|secret-link/);
  });
});

type AgentCall = { path: string; body: unknown; auth: string | null };
function fakeAgents(reply: (path: string, body: Record<string, unknown>) => Response) {
  const calls: AgentCall[] = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname, body = JSON.parse(String(init?.body ?? "{}"));
    calls.push({ path, body, auth: new Headers(init?.headers).get("authorization") });
    return reply(path, body);
  });
  return { calls, fetchFn: fetchFn as unknown as typeof fetch };
}
const okAgents = () => fakeAgents((path) => path === "/auth/link"
  ? Response.json({ token: TOKEN, expiresAt: "2026-11-19T10:15:00Z" })
  : Response.json({ userId: USER, projectId: `proj-${USER}` }));
const form = (path: string, fields: Record<string, string>, origin: string | null = "http://localhost:3000", ip = "203.0.113.7") =>
  new Request(`http://localhost:3000/api/auth/${path}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "cloudfront-viewer-address": `${ip}:1234`, ...(origin ? { origin } : {}) }, body: new URLSearchParams(fields).toString() });
const mailbox = () => { const sent: Mail[] = []; return { sent, mailer: { send: async (m: Mail) => { sent.push(m); } } }; };
const noLimit = { hit: () => true };

describe("POST /api/auth/magic", () => {
  it("asks the agents server for a link and emails it, with the token in the fragment only", async () => {
    const a = okAgents(), m = mailbox();
    const res = await handleMagic(form("magic", { email: " Founder@Example.TEST ", next: "/studio/runs" }), "magic", { env, agents, fetchFn: a.fetchFn, mailer: m.mailer, limiter: noLimit });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/signin?sent=1");
    expect(a.calls).toEqual([{ path: "/auth/link", body: { email: "founder@example.test" }, auth: `Bearer ${agents.token}` }]);
    expect(m.sent).toHaveLength(1);
    expect(m.sent[0].to).toBe("founder@example.test");
    expect(m.sent[0].text).toContain(`http://localhost:3000/signin/verify#token=${TOKEN}&next=%2Fstudio%2Fruns`);
    expect(m.sent[0].text).not.toContain(`?token=`);
  });
  it("answers the same 'sent' when the agents server refuses more links, and sends nothing", async () => {
    const a = fakeAgents(() => Response.json({ error: "too_many_links" }, { status: 429 })), m = mailbox();
    const res = await handleMagic(form("magic", { email: "a@example.test" }), "magic", { env, agents, fetchFn: a.fetchFn, mailer: m.mailer, limiter: noLimit });
    expect(res.headers.get("location")).toBe("http://localhost:3000/signin?sent=1");
    expect(m.sent).toHaveLength(0);
  });
  it("refuses another site's form, a bad email, and too many tries from one address", async () => {
    const a = okAgents(), m = mailbox();
    expect((await handleMagic(form("magic", { email: "a@example.test" }, "https://evil.example"), "magic", { env, agents, fetchFn: a.fetchFn, mailer: m.mailer, limiter: noLimit })).status).toBe(403);
    expect((await handleMagic(form("magic", { email: "a@example.test" }, null), "magic", { env, agents, fetchFn: a.fetchFn, mailer: m.mailer, limiter: noLimit })).status).toBe(403);
    const bad = await handleMagic(form("magic", { email: "nope" }), "magic", { env, agents, fetchFn: a.fetchFn, mailer: m.mailer, limiter: noLimit });
    expect(bad.headers.get("location")).toBe("http://localhost:3000/signin?error=invalid_email");
    const limiter = { hit: () => false };
    const slow = await handleMagic(form("magic", { email: "a@example.test" }), "magic", { env, agents, fetchFn: a.fetchFn, mailer: m.mailer, limiter });
    expect(slow.headers.get("location")).toBe("http://localhost:3000/signin?error=try_later");
    expect(a.calls).toHaveLength(0); expect(m.sent).toHaveLength(0);
  });
  it("never logs the email or the token when the mail service fails", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = okAgents();
    const res = await handleMagic(form("magic", { email: "founder@example.test" }), "magic", { env, agents, fetchFn: a.fetchFn, mailer: { send: async () => { throw new Error("mail service returned 500"); } }, limiter: noLimit });
    expect(res.headers.get("location")).toBe("http://localhost:3000/signin?error=unavailable");
    expect(JSON.stringify(err.mock.calls)).not.toMatch(/founder@example\.test|TTTT/);
  });
});

describe("POST /api/auth/verify", () => {
  it("redeems the token, sets the session cookie and goes to a safe next page", async () => {
    const a = okAgents();
    const res = await handleMagic(form("verify", { token: TOKEN, next: "/onboarding" }), "verify", { env, agents, fetchFn: a.fetchFn });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/onboarding");
    expect(a.calls).toEqual([{ path: "/auth/redeem", body: { token: TOKEN }, auth: `Bearer ${agents.token}` }]);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(new RegExp(`^${SESSION_COOKIE}=[^;]+; Max-Age=${MAGIC_SESSION_MAX_AGE_S}; Path=/; HttpOnly; SameSite=Lax$`));
    expect(await verifySession(readCookie(cookie, SESSION_COOKIE)!, SECRET)).toEqual({ userId: USER });
  });
  it("refuses a bad, spent or foreign token and an agents answer for someone else's project", async () => {
    const spent = fakeAgents(() => Response.json({ error: "invalid_token" }, { status: 400 }));
    for (const t of ["short", TOKEN]) {
      const r = await handleMagic(form("verify", { token: t }), "verify", { env, agents, fetchFn: spent.fetchFn });
      expect(r.headers.get("location")).toBe("http://localhost:3000/signin?error=link_invalid"); expect(r.headers.get("set-cookie")).toBeNull();
    }
    expect(spent.calls).toHaveLength(1);
    const odd = fakeAgents(() => Response.json({ userId: USER, projectId: "proj-someone-else" }));
    expect((await handleMagic(form("verify", { token: TOKEN }), "verify", { env, agents, fetchFn: odd.fetchFn })).headers.get("set-cookie")).toBeNull();
    expect((await handleMagic(form("verify", { token: TOKEN }, "https://evil.example"), "verify", { env, agents, fetchFn: okAgents().fetchFn })).status).toBe(403);
  });
  it("only sends the founder on to their own pages", () => {
    expect(safeNext("/studio/p/abc")).toBe("/studio/p/abc"); expect(safeNext("/onboarding")).toBe("/onboarding");
    for (const n of ["//evil.example", "https://evil.example", "/\\evil", "/api/auth/logout", "/studio/../x", "", undefined]) expect(safeNext(n)).toBe("/studio");
  });
  it("logout (POST from our site) clears the cookie; other actions are 404", async () => {
    const out = await handleMagic(new Request("http://localhost:3000/api/auth/logout", { method: "POST", headers: { origin: "http://localhost:3000" } }), "logout", { env, agents });
    expect(out.headers.get("location")).toBe("http://localhost:3000/signin");
    expect(out.headers.get("set-cookie")).toMatch(new RegExp(`^${SESSION_COOKIE}=; Max-Age=0`));
    expect((await handleMagic(new Request("http://localhost:3000/api/auth/login"), "login", { env, agents })).headers.get("location")).toBe("http://localhost:3000/signin");
    expect((await handleMagic(new Request("http://localhost:3000/api/auth/callback"), "callback", { env, agents })).status).toBe(404);
    expect((await handleMagic(form("magic", { email: "a@example.test" }), "magic", { env: { DEPLOY_ENV: "development" }, agents })).status).toBe(404);
  });
  it("logout is POST only: GET is 405 and a POST from another site is 403, and neither clears the cookie (D3b)", async () => {
    const get = await handleMagic(new Request("http://localhost:3000/api/auth/logout"), "logout", { env, agents });
    expect(get.status).toBe(405); expect(get.headers.get("allow")).toBe("POST"); expect(get.headers.get("set-cookie")).toBeNull();
    for (const origin of ["https://evil.example", undefined]) {
      const r = await handleMagic(new Request("http://localhost:3000/api/auth/logout", { method: "POST", headers: origin ? { origin } : {} }), "logout", { env, agents });
      expect(r.status).toBe(403); expect(r.headers.get("set-cookie")).toBeNull();
    }
  });
});

describe("the request session under magic-link sign-in", () => {
  const withCookie = async (method = "GET", origin?: string, userId = USER) => new Request("http://localhost:3000/api/studio/x", { method, headers: { cookie: `${SESSION_COOKIE}=${await signSession(userId, SECRET)}`, ...(origin ? { origin } : {}) } });
  // The agents server answers POST /auth/session; a user in `gone` has had their project deleted (D3b).
  const senv = { ...env, AGENTS_URL: agents.baseUrl, MASTRA_INTERNAL_TOKEN: agents.token };
  const gone = new Set<string>();
  const active = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => Response.json({ active: !gone.has(JSON.parse(String(init?.body)).userId) }));
  beforeEach(() => { gone.clear(); active.mockClear(); vi.stubGlobal("fetch", active); });
  afterEach(() => vi.unstubAllGlobals());
  it("is the signed-in founder and their project, never the dev session", async () => {
    expect(await requestSession(await withCookie(), senv)).toEqual({ userId: USER, projectId: `proj-${USER}` });
    expect(await getCurrentUser(await withCookie(), senv)).toEqual({ userId: USER, projectId: `proj-${USER}` });
    expect(await requestSession(new Request("http://localhost:3000/api/studio/x"), senv)).toBeNull();
    expect(await requestSession(await withCookie("POST", "http://localhost:3000"), senv)).not.toBeNull();
    expect(await requestSession(await withCookie("POST", "https://evil.example"), senv)).toBeNull();
    expect(await requestSession(await withCookie("POST"), senv)).toBeNull();
  });
  it("two founders get two projects", async () => {
    const other = "u_BBBBBBBBBBBBBBBBBBBBBB";
    const a = await requestSession(await withCookie(), senv), b = await requestSession(await withCookie("GET", undefined, other), senv);
    expect(a?.projectId).not.toBe(b?.projectId);
  });
  it("stops on the next request once the founder's project is deleted, though the cookie has not expired (D3b)", async () => {
    const cookie = await withCookie();
    expect(await requestSession(cookie.clone(), senv)).not.toBeNull();
    gone.add(USER);
    expect(await requestSession(cookie.clone(), senv)).toBeNull();
    expect(await getCurrentUser(cookie.clone(), senv)).toBeNull();
  });
  it("asks the agents server with the internal token and only the user id, on every request", async () => {
    await requestSession(await withCookie(), senv); await requestSession(await withCookie(), senv);
    expect(active).toHaveBeenCalledTimes(2);
    const [url, init] = active.mock.calls[0]!;
    expect(String(url)).toBe("http://agents:4111/auth/session");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${agents.token}`);
    expect(JSON.parse(String(init?.body))).toEqual({ userId: USER });
  });
  it("fails closed: no agents config, an error, a refusal or an odd answer is no session", async () => {
    const answers: Array<() => Promise<Response>> = [
      async () => Response.json({ error: "x" }, { status: 503 }), async () => Response.json({ active: true }, { status: 403 }),
      async () => { throw new Error("down"); }, async () => new Response("not json"), async () => Response.json({ active: "yes" }), async () => Response.json({}),
    ];
    for (const a of answers) { vi.stubGlobal("fetch", vi.fn(a)); expect(await requestSession(await withCookie(), senv)).toBeNull(); }
    vi.stubGlobal("fetch", active);
    expect(await requestSession(await withCookie(), env)).toBeNull(); // AGENTS_URL unset
    expect(active).not.toHaveBeenCalled();
  });
  it("the dev session and a missing cookie never ask the agents server", async () => {
    expect(await requestSession(new Request("http://localhost:3000/x"), { DEPLOY_ENV: "development", AGENTS_URL: agents.baseUrl, MASTRA_INTERNAL_TOKEN: agents.token })).toEqual({ userId: "dev-user", projectId: "dev-project" });
    expect(await requestSession(new Request("http://localhost:3000/x"), senv)).toBeNull();
    expect(active).not.toHaveBeenCalled();
  });
  it("no session is 401 once sign-in is configured, and stays 404 otherwise", async () => {
    const r = unauthenticated(env);
    expect(r.status).toBe(401); expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({ error: "Sign in required" });
    expect(unauthenticated({ DEPLOY_ENV: "production" }).status).toBe(404);
    expect(unauthenticated({ DEPLOY_ENV: "development" }).status).toBe(404);
  });
});
