import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { AgentsClientConfig } from "../agents/client";
import type { Session } from "../agents/session";
import { senderFor, type MailSender } from "../auth/mailer";
import { readMagicConfig } from "../auth/mode";

/**
 * A8: the digest email. The agents server builds it (POST /digest/build) for the signed-in founder's own project and names the recipient:
 * the verified account email (app.users), never an address typed into a project. This sends it through the one sender (`senderFor`:
 * Mailpit in development; SES stays off until step Z) with an opt-out link, also given as List-Unsubscribe (RFC 8058 one-click). An empty digest is not sent. Logs carry the outcome only:
 * never an email, a user id or idea text.
 */
export type DigestSendDeps = { env: Record<string, string | undefined>; agents: AgentsClientConfig | null; fetchFn?: typeof fetch; mailer?: MailSender };
export type DigestSendResult = { sent: true } | { sent: false; reason: "not_configured" | "empty" | "opted_out" | "no_account" | "unavailable" | "mail_failed" };

const Count = z.number().int().min(0).max(10_000);
const Built = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ready"), to: z.email().max(254), subject: z.string().min(1).max(200), text: z.string().min(1).max(20_000), counts: z.object({ waiting: Count, alerts: Count }) }),
  z.object({ status: z.enum(["empty", "opted_out", "no_account"]) }),
]);

const OPT_OUT_CONTEXT = "wisentry-digest-opt-out:v2:";
/** How long an opt-out link works after the digest that carried it was sent. */
export const OPT_OUT_TTL_MS = 90 * 86_400_000;
const mac = (secret: string, userId: string, exp: string) => createHmac("sha256", secret).update(`${OPT_OUT_CONTEXT}${userId}:${exp}`).digest("base64url");
/**
 * `<expiry, unix seconds>.<HMAC-SHA256>`: the HMAC signs the user id and the expiry under the session secret, with its own context so it is
 * never valid as anything else. Changing either part breaks the signature. The signature is base64url, 43 chars.
 */
export const optOutToken = (secret: string, userId: string, nowMs = Date.now()): string => {
  const exp = String(Math.floor((nowMs + OPT_OUT_TTL_MS) / 1000));
  return `${exp}.${mac(secret, userId, exp)}`;
};
export function verifyOptOutToken(secret: string, userId: string, token: string, nowMs = Date.now()): boolean {
  const m = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return false;
  const a = Buffer.from(mac(secret, userId, m[1])), b = Buffer.from(m[2]);
  const signed = a.length === b.length && timingSafeEqual(a, b);
  return signed && Number(m[1]) * 1000 > nowMs;
}
export const optOutUrl = (siteOrigin: string, secret: string, userId: string): string =>
  `${siteOrigin}/api/digest/opt-out?u=${encodeURIComponent(userId)}&t=${optOutToken(secret, userId)}`;

const footer = (siteOrigin: string, optOut: string) => [
  "",
  "",
  `Open your dashboard: ${siteOrigin}/dashboard`,
  "",
  "You get this digest because you signed in to Wisentry with this address.",
  `Opt out of these digests: ${optOut}`,
].join("\n");

const log = (outcome: string) => console.info(`digest: ${outcome}`);

export async function sendDigest(session: Session, d: DigestSendDeps): Promise<DigestSendResult> {
  let magic;
  try { magic = readMagicConfig(d.env); } catch { magic = null; }
  if (!magic || !d.agents) { log("not sent (not_configured)"); return { sent: false, reason: "not_configured" }; }
  let built: z.infer<typeof Built>;
  try {
    const res = await (d.fetchFn ?? fetch)(`${d.agents.baseUrl}/digest/build`, {
      method: "POST", signal: AbortSignal.timeout(d.agents.timeoutMs),
      headers: { "content-type": "application/json", authorization: `Bearer ${d.agents.token}`, "x-wisentry-user": session.userId, "x-wisentry-project": session.projectId },
      body: "{}",
    });
    if (!res.ok) { log(`not sent (build ${res.status})`); return { sent: false, reason: "unavailable" }; }
    const parsed = Built.safeParse(await res.json().catch(() => null));
    if (!parsed.success) { log("not sent (odd build answer)"); return { sent: false, reason: "unavailable" }; }
    built = parsed.data;
  } catch (e) {
    log(`not sent (build failed: ${e instanceof Error ? e.name : "unknown"})`);
    return { sent: false, reason: "unavailable" };
  }
  if (built.status !== "ready") { log(`not sent (${built.status})`); return { sent: false, reason: built.status }; }
  if (built.counts.waiting + built.counts.alerts === 0) { log("not sent (empty)"); return { sent: false, reason: "empty" }; }
  const mailer = d.mailer ?? senderFor(d.env, d.fetchFn);
  try {
    const optOut = optOutUrl(magic.siteOrigin, magic.secret, session.userId);
    // RFC 8058 one-click: the mail client POSTs "List-Unsubscribe=One-Click" to the same link, which the opt-out route accepts.
    const headers = { "List-Unsubscribe": `<${optOut}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
    await mailer.send({ to: built.to, subject: built.subject, text: built.text + footer(magic.siteOrigin, optOut), headers });
  } catch (e) {
    log(`not sent (mail failed: ${e instanceof Error ? e.name : "unknown"})`);
    return { sent: false, reason: "mail_failed" };
  }
  log("sent");
  return { sent: true };
}
