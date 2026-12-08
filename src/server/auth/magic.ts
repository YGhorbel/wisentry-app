import { z } from "zod";
import type { AgentsClientConfig } from "../agents/client";
import { createRateLimiter, type RateLimiter } from "../agents/rate-limit";
import { clientIp, hashIp } from "../waitlist/client-ip";
import { notAllowed, projectIdFor } from "./handlers";
import { senderFor, type MailSender } from "./mailer";
import { readMagicConfig, type MagicConfig } from "./mode";
import { SESSION_COOKIE, clearCookie, setCookie } from "./oidc";
import { MAGIC_SESSION_MAX_AGE_S, MAGIC_USER_ID, signSession } from "./session-token";

/**
 * Magic-link sign-in in the Next gateway (D3, dev and docker compose). The agents server owns users and one-time tokens; this file asks it for a
 * link, emails it, and turns a redeemed link into the session cookie. Nothing here logs an email, a token or a link.
 * POST /api/auth/magic   form {email, next}: 303 to /signin?sent=1 (also when the agents server refuses more links, so the answer says nothing).
 * POST /api/auth/verify  form {token, next}: 303 to the next page with the cookie, or to /signin?error=link_invalid.
 * POST /api/auth/logout (from our own site) clears the cookie; GET is 405. GET /api/auth/login goes to /signin. Anything else is 404.
 */
export type MagicDeps = {
  env: Record<string, string | undefined>;
  agents: AgentsClientConfig | null;
  fetchFn?: typeof fetch;
  mailer?: MailSender;
  limiter?: RateLimiter;
};

const MAX_FORM = 2048;
const defaultLimiter = createRateLimiter({ max: 5, windowMs: 10 * 60_000 });
const EmailSchema = z.string().max(254).transform((s) => s.trim().toLowerCase()).pipe(z.email().max(254));
const TokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const Redeemed = z.object({ userId: z.string().regex(MAGIC_USER_ID), projectId: z.string() }).refine((r) => r.projectId === projectIdFor(r.userId));
const NEXT = /^\/(studio|onboarding|dashboard)(\/[A-Za-z0-9_-]+)*\/?$/;

/** Only the founder's own pages, so a link cannot send anyone off-site. */
export const safeNext = (next: string | null | undefined): string => (next && next.length <= 200 && NEXT.test(next) ? next : "/studio");

const go = (to: string, cookies: string[] = []) => {
  const h = new Headers({ location: to, "cache-control": "no-store", "referrer-policy": "no-referrer" });
  for (const c of cookies) h.append("set-cookie", c);
  return new Response(null, { status: 303, headers: h });
};
const plain = (status: number) => new Response(status === 404 ? "Not found" : status === 403 ? "Forbidden" : "Sign-in failed. Try again.", { status, headers: { "cache-control": "no-store" } });

async function readForm(request: Request): Promise<URLSearchParams | null> {
  if (!(request.headers.get("content-type") ?? "").startsWith("application/x-www-form-urlencoded")) return null;
  const raw = await request.text().catch(() => "");
  return raw.length <= MAX_FORM ? new URLSearchParams(raw) : null;
}

async function callAgents(d: MagicDeps, path: string, body: unknown): Promise<Response> {
  const a = d.agents!;
  return (d.fetchFn ?? fetch)(`${a.baseUrl}${path}`, {
    method: "POST", signal: AbortSignal.timeout(10_000),
    headers: { "content-type": "application/json", authorization: `Bearer ${a.token}` }, body: JSON.stringify(body),
  });
}

const mailText = (link: string) =>
  `Sign in to Wisentry with this link:\n\n${link}\n\nIt works once, for 15 minutes. If you did not ask for it, ignore this email.\n`;

async function sendLink(request: Request, cfg: MagicConfig, d: MagicDeps): Promise<Response> {
  const signin = `${cfg.siteOrigin}/signin`;
  const f = await readForm(request);
  if (!f) return go(`${signin}?error=invalid_email`);
  const email = EmailSchema.safeParse(f.get("email") ?? "");
  if (!email.success) return go(`${signin}?error=invalid_email`);
  if (!(d.limiter ?? defaultLimiter).hit(hashIp(clientIp(request.headers), "signin-link"))) return go(`${signin}?error=try_later`);
  if (!d.agents) return go(`${signin}?error=unavailable`);
  let token: string;
  try {
    const res = await callAgents(d, "/auth/link", { email: email.data });
    if (res.status === 429) return go(`${signin}?sent=1`); // the cap holds; the visitor learns nothing about the address
    if (!res.ok) { console.error("signin: link failed:", res.status); return go(`${signin}?error=unavailable`); }
    const j = z.object({ token: TokenSchema }).safeParse(await res.json().catch(() => null));
    if (!j.success) { console.error("signin: link answer was not a token"); return go(`${signin}?error=unavailable`); }
    token = j.data.token;
  } catch (e) { console.error("signin: link failed:", e instanceof Error ? e.name : "unknown"); return go(`${signin}?error=unavailable`); }
  // The token rides in the fragment: browsers never send it to a server, so it stays out of access logs and Referer headers.
  const link = `${cfg.siteOrigin}/signin/verify#${new URLSearchParams({ token, next: safeNext(f.get("next")) }).toString()}`;
  try {
    await (d.mailer ?? senderFor(d.env, d.fetchFn)).send({ to: email.data, subject: "Your Wisentry sign-in link", text: mailText(link) });
  } catch (e) { console.error("signin: mail failed:", e instanceof Error ? e.name : "unknown"); return go(`${signin}?error=unavailable`); }
  return go(`${signin}?sent=1`);
}

async function redeem(request: Request, cfg: MagicConfig, d: MagicDeps): Promise<Response> {
  const fail = () => go(`${cfg.siteOrigin}/signin?error=link_invalid`);
  const f = await readForm(request);
  const token = TokenSchema.safeParse(f?.get("token") ?? "");
  if (!f || !token.success || !d.agents) return fail();
  try {
    const res = await callAgents(d, "/auth/redeem", { token: token.data });
    if (!res.ok) { if (res.status !== 400) console.error("signin: redeem failed:", res.status); return fail(); }
    const who = Redeemed.safeParse(await res.json().catch(() => null));
    if (!who.success) { console.error("signin: redeem answer did not match"); return fail(); }
    const session = await signSession(who.data.userId, cfg.secret);
    return go(`${cfg.siteOrigin}${safeNext(f.get("next"))}`, [setCookie(SESSION_COOKIE, session, MAGIC_SESSION_MAX_AGE_S, cfg.secureCookies)]);
  } catch (e) { console.error("signin: redeem failed:", e instanceof Error ? e.name : "unknown"); return fail(); }
}

export async function handleMagic(request: Request, action: string, d: MagicDeps): Promise<Response> {
  let cfg: MagicConfig | null;
  try { cfg = readMagicConfig(d.env); } catch { return plain(503); }
  if (!cfg) return plain(404);
  if (action === "logout") {
    // D3b: POST only, and only from our own site, so a link or a foreign form cannot sign the founder out.
    if (request.method !== "POST") return notAllowed();
    if (request.headers.get("origin") !== cfg.siteOrigin) return plain(403);
    return go(`${cfg.siteOrigin}/signin`, [clearCookie(SESSION_COOKIE, cfg.secureCookies)]);
  }
  if (action === "login" && request.method === "GET") return go(`${cfg.siteOrigin}/signin`);
  if ((action !== "magic" && action !== "verify") || request.method !== "POST") return plain(404);
  // A form from another site is refused outright (on top of SameSite cookies): no Origin, or a foreign one, is 403.
  if (request.headers.get("origin") !== cfg.siteOrigin) return plain(403);
  return action === "magic" ? sendLink(request, cfg, d) : redeem(request, cfg, d);
}
