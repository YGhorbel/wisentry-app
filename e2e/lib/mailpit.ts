/**
 * Reads mail from the local Mailpit HTTP API (GET /api/v1/messages, GET /api/v1/message/{ID}). Read only: nothing here deletes mail,
 * so earlier runs are told apart by recipient and by the time the request was made.
 */
export type MailSummary = { ID: string; Created: string; Subject: string; To: Array<{ Address: string; Name: string }> };

export const SIGNIN_SUBJECT = "Your Wisentry sign-in link";

/** The newest message to `to` with `subject`, created at or after `since`. */
export function pickMessage(list: MailSummary[], to: string, since: Date, subject: (s: string) => boolean): MailSummary | null {
  const want = to.toLowerCase();
  const hits = list.filter(
    (m) => subject(m.Subject) && new Date(m.Created).getTime() >= since.getTime() && m.To.some((r) => r.Address.toLowerCase() === want),
  );
  hits.sort((a, b) => new Date(b.Created).getTime() - new Date(a.Created).getTime());
  return hits[0] ?? null;
}

export const pickSignInMessage = (list: MailSummary[], to: string, since: Date) => pickMessage(list, to, since, (s) => s === SIGNIN_SUBJECT);

/** The `/signin/verify#token=...` link in the email text, only when it points at `baseURL` (the local web app). */
export function signInLinkFrom(text: string, baseURL: string): string | null {
  for (const raw of text.match(/https?:\/\/\S+/g) ?? []) {
    try {
      const u = new URL(raw);
      if (u.origin === new URL(baseURL).origin && u.pathname === "/signin/verify" && /(^#|&)token=/.test(u.hash)) return raw;
    } catch {
      // not a URL; keep looking
    }
  }
  return null;
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`e2e: Mailpit answered ${res.status}`);
  return res.json();
}

/** Polls Mailpit until a message matching `subject` reaches `to`, then returns its text body. */
export async function waitForMail(
  mailpitUrl: string,
  o: { to: string; since: Date; subject: (s: string) => boolean; timeoutMs?: number },
): Promise<string> {
  const deadline = Date.now() + (o.timeoutMs ?? 30_000);
  while (Date.now() < deadline) {
    const list = (await getJson(`${mailpitUrl}/api/v1/messages?limit=50`)) as { messages?: MailSummary[] };
    const hit = pickMessage(list.messages ?? [], o.to, o.since, o.subject);
    if (hit) return ((await getJson(`${mailpitUrl}/api/v1/message/${encodeURIComponent(hit.ID)}`)) as { Text?: string }).Text ?? "";
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error("e2e: no matching email reached Mailpit in time");
}

/** The sign-in link from the newest sign-in email to `to`. */
export async function waitForSignInLink(mailpitUrl: string, baseURL: string, to: string, since: Date): Promise<string> {
  const text = await waitForMail(mailpitUrl, { to, since, subject: (s) => s === SIGNIN_SUBJECT });
  const link = signInLinkFrom(text, baseURL);
  if (!link) throw new Error("e2e: the sign-in email has no local verify link");
  return link;
}
