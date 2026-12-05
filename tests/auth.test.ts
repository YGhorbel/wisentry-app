// @vitest-environment node
import { SignJWT, exportJWK, generateKeyPair, createLocalJWKSet } from "jose";
import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { requestSession } from "@/server/agents/request-session";
import { readAuthConfig } from "@/server/auth/config";
import { handleAuth, projectIdFor } from "@/server/auth/handlers";
import { FLOW_COOKIE, SESSION_COOKIE, loginUrl, newFlow, readCookie, setCookie } from "@/server/auth/oidc";
import { verifyIdToken } from "@/server/auth/token";

const ISSUER = "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_AbCdEf123";
const env = { COGNITO_ISSUER: ISSUER, COGNITO_CLIENT_ID: "client123", COGNITO_DOMAIN: "https://wisentry-founders-1.auth.us-east-1.amazoncognito.com", COGNITO_REDIRECT_URI: "https://wisentry.us/api/auth/callback" };
const cfg = readAuthConfig(env)!;
const SUB = "11111111-2222-3333-4444-555555555555";
let keys: ReturnType<typeof createLocalJWKSet>, sign: (claims?: Record<string, unknown>, o?: { iss?: string; aud?: string; exp?: string; alg?: string }) => Promise<string>;

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), alg: "RS256", use: "sig", kid: "k1" };
  keys = createLocalJWKSet({ keys: [jwk] });
  sign = (claims = {}, o = {}) => new SignJWT({ token_use: "id", sub: SUB, ...claims }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(o.iss ?? ISSUER).setAudience(o.aud ?? "client123").setIssuedAt().setExpirationTime(o.exp ?? "1h").sign(privateKey);
});

describe("sign-in settings", () => {
  it("are absent until all four are set, and refuse an address that is not Cognito or not https", () => {
    expect(readAuthConfig({})).toBeNull(); expect(readAuthConfig({ ...env, COGNITO_CLIENT_ID: "" })).toBeNull();
    expect(() => readAuthConfig({ ...env, COGNITO_ISSUER: "https://evil.example/pool" })).toThrow();
    expect(() => readAuthConfig({ ...env, COGNITO_DOMAIN: "http://x.example" })).toThrow();
    expect(() => readAuthConfig({ ...env, COGNITO_REDIRECT_URI: "http://wisentry.us/cb" })).toThrow();
    expect(readAuthConfig({ ...env, COGNITO_REDIRECT_URI: "http://localhost:3000/api/auth/callback" })?.secureCookies).toBe(false);
  });
});

describe("ID token check", () => {
  it("accepts a good token and returns the user id", async () => { expect(await verifyIdToken(await sign(), cfg, keys)).toEqual({ userId: SUB }); });
  it.each([
    ["wrong audience", () => sign({}, { aud: "other" })], ["wrong issuer", () => sign({}, { iss: "https://cognito-idp.us-east-1.amazonaws.com/other_Pool" })],
    ["expired", () => sign({}, { exp: "-1h" })], ["an access token", () => sign({ token_use: "access" })], ["a user id that does not fit the agents rule", () => sign({ sub: "a b/../c" })],
  ])("refuses %s", async (_n, make) => { expect(await verifyIdToken(await make(), cfg, keys)).toBeNull(); });
  it("refuses a token signed by another key, an unsigned token and junk", async () => {
    const other = await generateKeyPair("RS256");
    const forged = await new SignJWT({ token_use: "id", sub: SUB }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(ISSUER).setAudience("client123").setExpirationTime("1h").sign(other.privateKey);
    const none = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(JSON.stringify({ iss: ISSUER, aud: "client123", sub: SUB, token_use: "id", exp: 9999999999 })).toString("base64url")}.`;
    for (const t of [forged, none, "x.y.z", "", "a".repeat(7000)]) expect(await verifyIdToken(t, cfg, keys)).toBeNull();
  });
});

describe("hosted sign-in flow", () => {
  it("builds a PKCE code request: S256 challenge that matches the verifier, state, our client and redirect", () => {
    const f = newFlow();
    expect(f.challenge).toBe(createHash("sha256").update(f.verifier).digest("base64url"));
    const u = new URL(loginUrl(cfg, f));
    expect(u.origin + u.pathname).toBe(`${cfg.domain}/oauth2/authorize`);
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ response_type: "code", client_id: "client123", redirect_uri: cfg.redirectUri, code_challenge_method: "S256", state: f.state, code_challenge: f.challenge });
  });
  it("cookies are HttpOnly, SameSite=Lax and Secure on https", () => {
    expect(setCookie("a", "b", 60, true)).toBe("a=b; Max-Age=60; Path=/; HttpOnly; SameSite=Lax; Secure");
    expect(setCookie("a", "b", 60, false)).not.toContain("Secure");
    expect(readCookie("x=1; wis_session=tok; y=2", "wis_session")).toBe("tok");
  });
});

describe("/api/auth routes", () => {
  const agents = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
  const cookies = (r: Response) => r.headers.getSetCookie();
  it("is a 404 when sign-in is not configured, and for anything but GET", async () => {
    expect((await handleAuth(new Request("http://x/api/auth/login"), "login", { env: {}, agents })).status).toBe(404);
    expect((await handleAuth(new Request("http://x/api/auth/login", { method: "POST" }), "login", { env, agents })).status).toBe(404);
    expect((await handleAuth(new Request("http://x/api/auth/other"), "other", { env, agents })).status).toBe(404);
  });
  it("login redirects to the hosted page and keeps the state and verifier in a short-lived cookie", async () => {
    const r = await handleAuth(new Request("http://x/api/auth/login"), "login", { env, agents });
    expect(r.status).toBe(302); expect(r.headers.get("location")).toContain(`${cfg.domain}/oauth2/authorize`);
    expect(cookies(r)[0]).toMatch(new RegExp(`^${FLOW_COOKIE}=[\\w-]+\\.[\\w-]+; Max-Age=600; .*HttpOnly`));
  });
  async function callback(over: { state?: string; fetchFn?: typeof fetch; token?: string } = {}) {
    const f = newFlow();
    const token = over.token ?? (await sign());
    const fetchFn = over.fetchFn ?? vi.fn(async (url: string | URL | Request) => String(url).endsWith("/oauth2/token") ? Response.json({ id_token: token }) : Response.json({ projectId: projectIdFor(SUB) })) as unknown as typeof fetch;
    const req = new Request(`http://x/api/auth/callback?code=abc&state=${over.state ?? f.state}`, { headers: { cookie: `${FLOW_COOKIE}=${f.state}.${f.verifier}` } });
    return { res: await handleAuth(req, "callback", { env, agents, fetchFn, keys }), fetchFn: fetchFn as unknown as ReturnType<typeof vi.fn>, f };
  }
  it("callback swaps the code (with the verifier), checks the token, creates the founder's project and sets the session cookie", async () => {
    const { res, fetchFn, f } = await callback();
    expect(res.status).toBe(302); expect(res.headers.get("location")).toBe("https://wisentry.us/");
    expect(cookies(res).some((c) => c.startsWith(`${SESSION_COOKIE}=`) && c.includes("HttpOnly") && c.includes("Secure"))).toBe(true);
    const calls = fetchFn.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(String(calls[0]![1].body)).toContain(`code_verifier=${f.verifier}`);
    expect(calls[1]![0]).toBe("http://agents/projects/ensure");
    expect((calls[1]![1].headers as Record<string, string>)["x-wisentry-user"]).toBe(SUB);
  });
  it("callback refuses a state that is not ours, a bad token, a failed code swap and an unreachable agents server, and sets no session", async () => {
    const bad = [await callback({ state: "forged" }), await callback({ token: "junk" }), await callback({ fetchFn: vi.fn(async () => new Response("no", { status: 400 })) as unknown as typeof fetch })];
    for (const b of bad) { expect(b.res.headers.get("location")).toContain("signin=failed"); expect(cookies(b.res).some((c) => c.startsWith(`${SESSION_COOKIE}=`) && !c.includes("Max-Age=0"))).toBe(false); }
    const down = await callback({ fetchFn: vi.fn(async (u: string | URL | Request) => { if (String(u).endsWith("/oauth2/token")) return Response.json({ id_token: await sign() }); throw new Error("down"); }) as unknown as typeof fetch });
    expect(down.res.status).toBe(502);
  });
  it("logout (POST from our site) clears the session and goes to Cognito's sign-out", async () => {
    const r = await handleAuth(new Request("https://wisentry.us/api/auth/logout", { method: "POST", headers: { origin: "https://wisentry.us" } }), "logout", { env, agents });
    expect(r.headers.get("location")).toContain(`${cfg.domain}/logout`);
    expect(cookies(r).some((c) => c.startsWith(`${SESSION_COOKIE}=;`) && c.includes("Max-Age=0"))).toBe(true);
  });
  it("logout is POST only: GET is 405 and a POST from another site is 403, and neither clears the session (D3b)", async () => {
    const get = await handleAuth(new Request("https://wisentry.us/api/auth/logout"), "logout", { env, agents });
    expect(get.status).toBe(405); expect(get.headers.get("allow")).toBe("POST"); expect(cookies(get)).toEqual([]);
    for (const origin of ["https://evil.example", undefined]) {
      const r = await handleAuth(new Request("https://wisentry.us/api/auth/logout", { method: "POST", headers: origin ? { origin } : {} }), "logout", { env, agents });
      expect(r.status).toBe(403); expect(cookies(r)).toEqual([]);
    }
    expect((await handleAuth(new Request("https://wisentry.us/api/auth/login", { method: "POST", headers: { origin: "https://wisentry.us" } }), "login", { env, agents })).status).toBe(404);
  });
});

describe("the session of a request", () => {
  const withCookie = async (method = "GET", headers: Record<string, string> = {}, token?: string) => new Request("https://wisentry.us/api/report", { method, headers: { cookie: `${SESSION_COOKIE}=${token ?? (await sign())}`, ...headers } });
  it("development without sign-in keeps the fixed dev session", async () => {
    expect(await requestSession(new Request("http://x"), { DEPLOY_ENV: "development" })).toEqual({ userId: "dev-user", projectId: "dev-project" });
  });
  it("production without sign-in has no session", async () => { expect(await requestSession(new Request("http://x"), { DEPLOY_ENV: "production" })).toBeNull(); });
  it("with sign-in configured the dev session is never a fallback: no cookie, a bad cookie or a forged one is no session", async () => {
    const e = { ...env, DEPLOY_ENV: "development" };
    expect(await requestSession(new Request("https://wisentry.us/x"), e, keys)).toBeNull();
    expect(await requestSession(await withCookie("GET", {}, "junk"), e, keys)).toBeNull();
  });
  it("a valid cookie gives that user and their own project", async () => {
    expect(await requestSession(await withCookie(), env, keys)).toEqual({ userId: SUB, projectId: `proj-${SUB}` });
  });
  it("a request that changes something must come from our own site", async () => {
    expect(await requestSession(await withCookie("POST"), env, keys)).toBeNull();
    expect(await requestSession(await withCookie("POST", { origin: "https://evil.example" }), env, keys)).toBeNull();
    expect(await requestSession(await withCookie("POST", { origin: "https://wisentry.us" }), env, keys)).toEqual({ userId: SUB, projectId: `proj-${SUB}` });
  });
});
