import { z } from "zod";
import type { AgentsClientConfig } from "./client";
import { unauthenticated } from "../auth/current-user";
import { requestSession } from "./request-session";

/**
 * Gateway for the privacy consent (brick 8b). GET shows the terms and whether this user accepted; POST accepts a version; DELETE withdraws.
 * No UI here: the founder's page calls it. Identity is set from the session, never from the browser.
 */
const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const Accept = z.object({ version: z.string().min(1).max(40) }).strict();
export type ConsentGatewayDeps = { env: Record<string, string | undefined>; config: AgentsClientConfig | null; fetchFn?: typeof fetch };

export async function handleConsent(request: Request, d: ConsentGatewayDeps): Promise<Response> {
  const session = await requestSession(request, d.env);
  if (!session) return unauthenticated(d.env);
  if (!["GET", "POST", "DELETE"].includes(request.method)) return json({ error: "Not found" }, 404);
  let body: unknown;
  if (request.method === "POST") {
    const raw = await request.text().catch(() => "");
    const parsed = raw.length <= 256 ? Accept.safeParse((() => { try { return JSON.parse(raw); } catch { return null; } })()) : null;
    if (!parsed?.success) return json({ error: "Invalid request" }, 400);
    body = parsed.data;
  }
  if (!d.config) return json({ error: "Agents server is not configured" }, 503);
  try {
    const res = await (d.fetchFn ?? fetch)(`${d.config.baseUrl}/consent`, {
      method: request.method, signal: AbortSignal.timeout(15_000), body: body === undefined ? undefined : JSON.stringify(body),
      headers: { authorization: `Bearer ${d.config.token}`, "x-wisentry-user": session.userId, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    });
    if (res.status === 400) return json({ error: "Invalid request" }, 400);
    if (!res.ok) { console.error("consent gateway: upstream", res.status); return json({ error: "Not available. Try again." }, 502); }
    return json(await res.json().catch(() => ({})), 200);
  } catch (e) {
    console.error("consent gateway failed:", e instanceof Error ? e.name : "unknown");
    return json({ error: "Not available. Try again." }, 502);
  }
}
