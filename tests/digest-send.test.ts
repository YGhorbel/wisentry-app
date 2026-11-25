// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE } from "@/server/auth/oidc";
import { signSession } from "@/server/auth/session-token";
import { mailpitSender } from "@/server/auth/mailer";
import { handleDigestOptOut } from "@/server/digest/opt-out";
import { optOutToken, sendDigest, verifyOptOutToken } from "@/server/digest/send";
import { handleDigestSend } from "@/server/digest/trigger";

const SECRET = "s".repeat(40);
const env = { DEPLOY_ENV: "development", AUTH_SESSION_SECRET: SECRET, AUTH_SITE_URL: "http://localhost:3000", MAILPIT_URL: "http://mailpit:8025" };
const agents = { baseUrl: "http://agents:4111", token: "i".repeat(32), timeoutMs: 1000 };
const USER = "u_AAAAAAAAAAAAAAAAAAAAAA";
const session = { userId: USER, projectId: `proj-${USER}` };
const ACCOUNT = "founder@account.test";
const IDEA = "a vegan dog food subscription for busy parents";
const PROMO = ["upgrade", "offer", "discount", "deal", "free", "trial", "pricing", "premium", "limited time", "sale", "subscribe", "promo", "buy", "$"];
const DAY = 86_400_000;
const ready = { status: "ready", to: ACCOUNT, subject: "Your Wisentry digest: 1 waiting, 0 alerts", text: "Here is what changed in your Wisentry project.\n\nWaiting for your answer (1)\n- A run waits for you to approve its quote (since 2026-11-23)", counts: { waiting: 1, alerts: 0 } };

type Call = { url: string; init?: RequestInit };
function fakeFetch(build: unknown, opts: { buildStatus?: number; mailStatus?: number; active?: boolean } = {}) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u.endsWith("/auth/session")) return Response.json({ active: opts.active ?? true });
    if (u.endsWith("/digest/build")) return Response.json(build, { status: opts.buildStatus ?? 200 });
    if (u.endsWith("/digest/opt-out")) return Response.json({ optedOut: true });
    if (u.endsWith("/api/v1/send")) return new Response("{}", { status: opts.mailStatus ?? 200 });
    return new Response("no", { status: 404 });
  }) as unknown as typeof fetch;
  const mails = () => calls.filter((c) => c.url === "http://mailpit:8025/api/v1/send").map((c) => JSON.parse(String(c.init!.body)));
  return { fn, calls, mails };
}
function spyLogs() {
  const logs: string[] = [];
  for (const m of ["log", "info", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(" ")); });
  return logs;
}
const noLeak = (logs: string[]) => { for (const l of logs) { expect(l).not.toContain("@"); expect(l).not.toContain("vegan"); expect(l).not.toContain(USER); } };

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("sendDigest", () => {
  it("sends exactly one mail, to the account email the agents server returned, through the one sender (Mailpit)", async () => {
    const f = fakeFetch(ready);
    const logs = spyLogs();
    expect(await sendDigest(session, { env, agents, fetchFn: f.fn })).toEqual({ sent: true });
    const mails = f.mails();
    expect(mails).toHaveLength(1);
    expect(mails[0].To).toEqual([{ Email: ACCOUNT, Name: "" }]);
    expect(mails[0].From.Email).toBe("signin@wisentry.local");
    const build = f.calls.find((c) => c.url.endsWith("/digest/build"))!;
    expect(build.init!.body).toBe("{}"); // no recipient is ever sent upstream
    expect(new Headers(build.init!.headers).get("x-wisentry-project")).toBe(`proj-${USER}`);
    noLeak(logs);
  });

  it("has an opt-out link that verifies for this user only", async () => {
    const f = fakeFetch(ready);
    spyLogs();
    await sendDigest(session, { env, agents, fetchFn: f.fn });
    const text: string = f.mails()[0].Text;
    const link = /http:\/\/localhost:3000\/api\/digest\/opt-out\?u=([^&\s]+)&t=([0-9]+\.[A-Za-z0-9_-]{43})/.exec(text);
    expect(link).not.toBeNull();
    expect(link![1]).toBe(USER);
    expect(verifyOptOutToken(SECRET, USER, link![2])).toBe(true);
    expect(verifyOptOutToken(SECRET, "u_BBBBBBBBBBBBBBBBBBBBBB", link![2])).toBe(false);
    expect(verifyOptOutToken("x".repeat(40), USER, link![2])).toBe(false);
  });

  it("carries List-Unsubscribe and List-Unsubscribe-Post (RFC 8058) for the same opt-out link", async () => {
    const f = fakeFetch(ready);
    spyLogs();
    await sendDigest(session, { env, agents, fetchFn: f.fn });
    const m = f.mails()[0];
    const inText = /(http:\/\/localhost:3000\/api\/digest\/opt-out\?\S+)/.exec(m.Text)![1];
    expect(m.Headers["List-Unsubscribe"]).toBe(`<${inText}>`);
    expect(m.Headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("has no promo content", async () => {
    const f = fakeFetch(ready);
    spyLogs();
    await sendDigest(session, { env, agents, fetchFn: f.fn });
    const m = f.mails()[0];
    const all = `${m.Subject}\n${m.Text}`.toLowerCase().replace(/https?:\/\/\S+/g, "");
    for (const w of PROMO) expect(all, w).not.toContain(w);
  });

  it("sends nothing for an empty, opted-out or account-less digest, or a ready one with zero counts", async () => {
    for (const build of [{ status: "empty" }, { status: "opted_out" }, { status: "no_account" }, { ...ready, counts: { waiting: 0, alerts: 0 } }]) {
      const f = fakeFetch(build);
      spyLogs();
      const r = await sendDigest(session, { env, agents, fetchFn: f.fn });
      expect(r.sent).toBe(false);
      expect(f.mails()).toHaveLength(0);
    }
  });

  it("refuses an answer whose recipient is not an email, and logs no email or idea text when things fail", async () => {
    for (const [build, o] of [[{ ...ready, to: "not an email" }, {}], [ready, { buildStatus: 503 }], [ready, { mailStatus: 500 }], [{ ...ready, text: IDEA, to: 42 }, {}]] as const) {
      const f = fakeFetch(build, o);
      const logs = spyLogs();
      const r = await sendDigest(session, { env, agents, fetchFn: f.fn });
      expect(r.sent).toBe(false);
      noLeak(logs);
    }
  });

  it("is not configured without the magic-link settings or the agents server", async () => {
    const f = fakeFetch(ready);
    expect(await sendDigest(session, { env: { DEPLOY_ENV: "development" }, agents, fetchFn: f.fn })).toEqual({ sent: false, reason: "not_configured" });
    expect(await sendDigest(session, { env, agents: null, fetchFn: f.fn })).toEqual({ sent: false, reason: "not_configured" });
    expect(await sendDigest(session, { env: { ...env, DEPLOY_ENV: "production" }, agents, fetchFn: f.fn })).toEqual({ sent: false, reason: "not_configured" });
    expect(f.calls).toHaveLength(0);
  });
});

describe("opt-out link", () => {
  const url = (t = optOutToken(SECRET, USER), u = USER) => `http://localhost:3000/api/digest/opt-out?u=${u}&t=${t}`;

  it("GET shows a confirm form and changes nothing (mail scanners open links)", async () => {
    const f = fakeFetch(ready);
    const res = await handleDigestOptOut(new Request(url()), { env, agents, fetchFn: f.fn });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<form method=\"post\"");
    expect(f.calls).toHaveLength(0);
  });

  it("POST with a valid token opts this user's own project out", async () => {
    const f = fakeFetch(ready);
    const logs = spyLogs();
    const res = await handleDigestOptOut(new Request(url(), { method: "POST" }), { env, agents, fetchFn: f.fn });
    expect(res.status).toBe(200);
    const call = f.calls.find((c) => c.url === "http://agents:4111/digest/opt-out")!;
    const h = new Headers(call.init!.headers);
    expect(h.get("x-wisentry-user")).toBe(USER);
    expect(h.get("x-wisentry-project")).toBe(`proj-${USER}`);
    expect(h.get("authorization")).toBe(`Bearer ${agents.token}`);
    noLeak(logs);
  });

  it("refuses a forged token, another user's token or an odd user id", async () => {
    const f = fakeFetch(ready);
    for (const u of [url("A".repeat(43)), url(optOutToken(SECRET, "u_BBBBBBBBBBBBBBBBBBBBBB")), url(optOutToken(SECRET, "dev-user"), "dev-user")]) {
      expect((await handleDigestOptOut(new Request(u, { method: "POST" }), { env, agents, fetchFn: f.fn })).status).toBe(400);
    }
    expect(f.calls).toHaveLength(0);
  });

  it("a token is valid for 90 days from when it was issued, then not", async () => {
    const issued = Date.UTC(2026, 10, 24);
    const t = optOutToken(SECRET, USER, issued);
    expect(verifyOptOutToken(SECRET, USER, t, issued)).toBe(true);
    expect(verifyOptOutToken(SECRET, USER, t, issued + 89 * DAY)).toBe(true);
    expect(verifyOptOutToken(SECRET, USER, t, issued + 90 * DAY + 1000)).toBe(false);
  });

  it("refuses an expired token with the same neutral answer as a forged one, and calls nothing", async () => {
    const f = fakeFetch(ready);
    const expired = await handleDigestOptOut(new Request(url(optOutToken(SECRET, USER, Date.now() - 91 * DAY)), { method: "POST" }), { env, agents, fetchFn: f.fn });
    const forged = await handleDigestOptOut(new Request(url("A".repeat(43)), { method: "POST" }), { env, agents, fetchFn: f.fn });
    expect(expired.status).toBe(400);
    expect(await expired.text()).toBe(await forged.text());
    const get = await handleDigestOptOut(new Request(url(optOutToken(SECRET, USER, Date.now() - 91 * DAY))), { env, agents, fetchFn: f.fn });
    expect(get.status).toBe(400);
    expect(f.calls).toHaveLength(0);
  });

  it("refuses a tampered token: a pushed-out expiry or a changed signature", async () => {
    const f = fakeFetch(ready);
    const t = optOutToken(SECRET, USER, Date.now() - 91 * DAY);
    const [exp, mac] = t.split(".");
    const later = `${Number(exp) + 365 * 86_400}.${mac}`;
    const flipped = `${optOutToken(SECRET, USER).split(".")[0]}.${(mac[0] === "A" ? "B" : "A") + mac.slice(1)}`;
    for (const bad of [later, flipped, mac, `${exp}.${mac}x`]) {
      expect(verifyOptOutToken(SECRET, USER, bad)).toBe(false);
      expect((await handleDigestOptOut(new Request(url(bad), { method: "POST" }), { env, agents, fetchFn: f.fn })).status).toBe(400);
    }
    expect(f.calls).toHaveLength(0);
  });

  it("accepts the RFC 8058 one-click POST at the mail's List-Unsubscribe address", async () => {
    const f = fakeFetch(ready);
    spyLogs();
    await sendDigest(session, { env, agents, fetchFn: f.fn });
    const target = /^<(.+)>$/.exec(f.mails()[0].Headers["List-Unsubscribe"])![1];
    const res = await handleDigestOptOut(new Request(target, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click",
    }), { env, agents, fetchFn: f.fn });
    expect(res.status).toBe(200);
    expect(f.calls.filter((c) => c.url === "http://agents:4111/digest/opt-out")).toHaveLength(1);
  });

  it("is not there without the magic-link settings", async () => {
    const f = fakeFetch(ready);
    expect((await handleDigestOptOut(new Request(url(), { method: "POST" }), { env: { DEPLOY_ENV: "production" }, agents, fetchFn: f.fn })).status).toBe(404);
  });
});

describe("mail headers through the sender", () => {
  it("Mailpit gets the extra headers; a mail without any sends none", async () => {
    const f = fakeFetch(ready);
    const sender = mailpitSender({ baseUrl: "http://mailpit:8025", from: "Wisentry <signin@wisentry.local>", fetchFn: f.fn });
    await sender.send({ to: ACCOUNT, subject: "s", text: "t", headers: { "List-Unsubscribe": "<http://localhost:3000/x>" } });
    await sender.send({ to: ACCOUNT, subject: "s", text: "t" });
    const [a, b] = f.mails();
    expect(a.Headers).toEqual({ "List-Unsubscribe": "<http://localhost:3000/x>" });
    expect(b.Headers).toBeUndefined();
  });

  it("refuses a header that could inject another header", async () => {
    const f = fakeFetch(ready);
    const sender = mailpitSender({ baseUrl: "http://mailpit:8025", from: "Wisentry <signin@wisentry.local>", fetchFn: f.fn });
    const bad: Record<string, string>[] = [{ "List-Unsubscribe": "<x>\r\nBcc: a@b.test" }, { "Bad:Name": "v" }, { "": "v" }];
    for (const headers of bad) {
      await expect(sender.send({ to: ACCOUNT, subject: "s", text: "t", headers })).rejects.toThrow();
    }
    expect(f.mails()).toHaveLength(0);
  });
});

describe("Send now trigger (development only)", () => {
  const post = async (cookie: string, origin = "http://localhost:3000") => new Request("http://localhost:3000/api/digest/send", { method: "POST", headers: { cookie, origin } });

  const withAgents = { ...env, AGENTS_URL: agents.baseUrl, MASTRA_INTERNAL_TOKEN: agents.token }; // the session check reads these

  it("POST sends the signed-in founder's digest once", async () => {
    const f = fakeFetch(ready);
    vi.stubGlobal("fetch", f.fn); // the session check (D3b) uses the global fetch
    spyLogs();
    const cookie = `${SESSION_COOKIE}=${await signSession(USER, SECRET)}`;
    const res = await handleDigestSend(await post(cookie), { env: withAgents, agents, fetchFn: f.fn });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: true });
    expect(f.mails()).toHaveLength(1);
  });

  it("needs a signed-in session from our own site", async () => {
    const f = fakeFetch(ready);
    vi.stubGlobal("fetch", f.fn);
    const cookie = `${SESSION_COOKIE}=${await signSession(USER, SECRET)}`;
    expect((await handleDigestSend(await post(""), { env: withAgents, agents, fetchFn: f.fn })).status).toBe(401);
    expect((await handleDigestSend(await post(cookie, "http://evil.example"), { env: withAgents, agents, fetchFn: f.fn })).status).toBe(401);
    expect(f.mails()).toHaveLength(0);
  });

  it("does not exist outside development", async () => {
    const f = fakeFetch(ready);
    vi.stubGlobal("fetch", f.fn);
    const cookie = `${SESSION_COOKIE}=${await signSession(USER, SECRET)}`;
    for (const e of [{ ...env, DEPLOY_ENV: "production" }, { ...env, DEPLOY_ENV: undefined, NODE_ENV: "production" }]) {
      expect((await handleDigestSend(await post(cookie), { env: e, agents, fetchFn: f.fn })).status).toBe(404);
      expect((await handleDigestSend(new Request("http://localhost:3000/api/digest/send"), { env: e, agents, fetchFn: f.fn })).status).toBe(404);
    }
    expect(f.mails()).toHaveLength(0);
  });

  it("GET shows the Send now button", async () => {
    const res = await handleDigestSend(new Request("http://localhost:3000/api/digest/send"), { env, agents });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Send now");
  });
});
