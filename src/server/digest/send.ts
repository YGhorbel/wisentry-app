import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { AgentsClientConfig } from "../agents/client";
import type { Session } from "../agents/session";
import { senderFor, type MailSender } from "../auth/mailer";
import { readMagicConfig } from "../auth/mode";

/**
 * A8: the digest email. The agents server builds it (POST /digest/build) for the signed-in founder's own project and names the recipient:
 * the verified account email (app.users), never an address typed into a project. This sends it through the one sender (`senderFor`:
 * Mailpit in development; SES stays off until step Z) with an opt-out link. An empty digest is not sent. Logs carry the outcome only:
 * never an email, a user id or idea text.
 */
export type DigestSendDeps = { env: Record<string, string | undefined>; agents: AgentsClientConfig | null; fetchFn?: typeof fetch; mailer?: MailSender };
export type DigestSendResult = { sent: true } | { sent: false; reason: "not_configured" | "empty" | "opted_out" | "no_account" | "unavailable" | "mail_failed" };

const Count = z.number().int().min(0).max(10_000);
const Built = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ready"), to: z.email().max(254), subject: z.string().min(1).max(200), text: z.string().min(1).max(20_000), counts: z.object({ waiting: Count, alerts: Count }) }),
  z.object({ status: z.enum(["empty", "opted_out", "no_account"]) }),
]);

const OPT_OUT_CONTEXT = "wisentry-digest-opt-out:v1:";
/** HMAC-SHA256 of the user id under the session secret, with its own context so it is never valid as anything else. base64url, 43 chars. */
export const optOutToken = (secret: string, userId: string): string => createHmac("sha256", secret).update(OPT_OUT_CONTEXT + userId).digest("base64url");
export function verifyOptOutToken(secret: string, userId: string, token: string): boolean {
  const a = Buffer.from(optOutToken(secret, userId)), b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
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
    await mailer.send({ to: built.to, subject: built.subject, text: built.text + footer(magic.siteOrigin, optOutUrl(magic.siteOrigin, magic.secret, session.userId)) });
  } catch (e) {
    log(`not sent (mail failed: ${e instanceof Error ? e.name : "unknown"})`);
    return { sent: false, reason: "mail_failed" };
  }
  log("sent");
  return { sent: true };
}
