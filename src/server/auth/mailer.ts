import { readMagicConfig } from "./mode";

/**
 * Where the sign-in email goes (D3). Injectable: Mailpit locally and in docker compose; SES later. A sender never logs the address or the link,
 * and its errors never hold them either.
 */
export type Mail = { to: string; subject: string; text: string; html?: string; headers?: Record<string, string> };
export type MailSender = { send(mail: Mail): Promise<void> };

/** "Name <a@b>" or "a@b". */
export function parseFrom(from: string): { Email: string; Name: string } {
  const m = /^\s*(.*?)\s*<([^<>\s]+@[^<>\s]+)>\s*$/.exec(from);
  return m ? { Email: m[2], Name: m[1] } : { Email: from.trim(), Name: "" };
}

/** Extra headers (e.g. List-Unsubscribe): a name is printable ASCII without a colon, a value has no line break or control character. */
const HEADER_NAME = /^[\x21-\x39\x3b-\x7e]+$/;
const HEADER_VALUE = /^[^\x00-\x1f\x7f]*$/;
function checkHeaders(headers: Record<string, string> | undefined): void {
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (!HEADER_NAME.test(k) || typeof v !== "string" || !HEADER_VALUE.test(v)) throw new Error("mail header is not valid");
  }
}

/** Mailpit's send API: POST {base}/api/v1/send. Mailpit catches every message; nothing leaves the machine. */
export function mailpitSender(o: { baseUrl: string; from: string; fetchFn?: typeof fetch }): MailSender {
  return {
    async send(mail) {
      checkHeaders(mail.headers);
      const res = await (o.fetchFn ?? fetch)(`${o.baseUrl}/api/v1/send`, {
        method: "POST", signal: AbortSignal.timeout(10_000), headers: { "content-type": "application/json" },
        body: JSON.stringify({ From: parseFrom(o.from), To: [{ Email: mail.to, Name: "" }], Subject: mail.subject, Text: mail.text, ...(mail.html ? { HTML: mail.html } : {}), ...(mail.headers ? { Headers: mail.headers } : {}) }),
      });
      if (!res.ok) throw new Error(`mail service returned ${res.status}`);
    },
  };
}

/** No mail service configured: say so, without the address or the link. */
export const logSender: MailSender = { async send() { console.info("signin: would send a sign-in email (no MAILPIT_URL set)"); } };

export function senderFor(env: Record<string, string | undefined>, fetchFn?: typeof fetch): MailSender {
  const cfg = readMagicConfig(env);
  return cfg?.mailpitUrl ? mailpitSender({ baseUrl: cfg.mailpitUrl, from: cfg.from, fetchFn }) : logSender;
}
