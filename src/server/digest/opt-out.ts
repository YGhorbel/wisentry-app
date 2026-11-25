import type { AgentsClientConfig } from "../agents/client";
import { readMagicConfig } from "../auth/mode";
import { MAGIC_USER_ID } from "../auth/session-token";
import { verifyOptOutToken } from "./send";

/**
 * A8: the digest's opt-out link, /api/digest/opt-out?u=<user id>&t=<expiry>.<hmac>. The token signs the user id and an expiry 90 days out,
 * so the link works without a session (from any mail client), only for that user and only until it expires; an expired or tampered token
 * gets the same answer as a forged one. GET shows a confirm button and changes nothing, because mail scanners open links; POST (the confirm
 * button, or a mail client's RFC 8058 one-click POST of "List-Unsubscribe=One-Click" to the List-Unsubscribe address) opts the user's own
 * project `proj-<user id>` out on the agents server. Logs carry the outcome only.
 */
export type OptOutDeps = { env: Record<string, string | undefined>; agents: AgentsClientConfig | null; fetchFn?: typeof fetch };

const TOKEN = /^\d{1,12}\.[A-Za-z0-9_-]{43}$/;
const html = (body: string, status = 200) => new Response(
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Wisentry digest</title></head><body>${body}</body></html>`,
  { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } },
);

export async function handleDigestOptOut(request: Request, d: OptOutDeps): Promise<Response> {
  let magic;
  try { magic = readMagicConfig(d.env); } catch { magic = null; }
  if (!magic) return html("<p>Not available.</p>", 404);
  const q = new URL(request.url).searchParams;
  const userId = q.get("u") ?? "", token = q.get("t") ?? "";
  if (!MAGIC_USER_ID.test(userId) || !TOKEN.test(token) || !verifyOptOutToken(magic.secret, userId, token)) return html("<p>This link is not valid.</p>", 400);
  if (request.method === "GET") {
    // Both values passed the patterns above, so they hold no markup.
    return html(`<h1>Stop the Wisentry digest?</h1><form method="post" action="/api/digest/opt-out?u=${userId}&amp;t=${token}"><button type="submit">Opt out of the digest</button></form>`);
  }
  if (request.method !== "POST") return html("<p>Not available.</p>", 405);
  if (!d.agents) return html("<p>Not available right now. Try again later.</p>", 503);
  try {
    const res = await (d.fetchFn ?? fetch)(`${d.agents.baseUrl}/digest/opt-out`, {
      method: "POST", signal: AbortSignal.timeout(d.agents.timeoutMs),
      headers: { "content-type": "application/json", authorization: `Bearer ${d.agents.token}`, "x-wisentry-user": userId, "x-wisentry-project": `proj-${userId}` },
      body: "{}",
    });
    if (!res.ok) { console.warn(`digest opt-out: upstream ${res.status}`); return html("<p>Not available right now. Try again later.</p>", 502); }
  } catch (e) {
    console.warn(`digest opt-out failed: ${e instanceof Error ? e.name : "unknown"}`);
    return html("<p>Not available right now. Try again later.</p>", 502);
  }
  console.info("digest: opted out");
  return html("<h1>Done</h1><p>You will not get the Wisentry digest any more.</p>");
}
