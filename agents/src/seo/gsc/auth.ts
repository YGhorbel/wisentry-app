import { createSign } from "node:crypto";
import { z } from "zod";

/** Read-only Search Console scope. Nothing here can change the property. */
export const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
export const GSC_KEY_ENV = "GSC_KEY_FILE";
/** The one Search Console property the server pulls until a per-project mapping exists. Shared by gsc:pull and POST /seo/gsc/pull. */
export const DEFAULT_GSC_SITE = "sc-domain:wisentry.us";

/** The one place network happens. Tests pass a fake; the real one wraps fetch. */
export type GscTransport = (req: { url: string; method: "GET" | "POST"; headers: Record<string, string>; body?: string }) => Promise<{ status: number; body: string }>;

export const fetchTransport: GscTransport = async (r) => {
  const res = await fetch(r.url, { method: r.method, headers: r.headers, body: r.body, signal: AbortSignal.timeout(30_000) });
  return { status: res.status, body: await res.text() };
};

export type GscKey = { clientEmail: string; privateKey: string; tokenUri: string };
export type GscConfig = { configured: true; key: GscKey } | { configured: false; reason: string };

const keyFile = z.object({
  client_email: z.string().min(3),
  private_key: z.string().includes("PRIVATE KEY"),
  token_uri: z.string().url().default("https://oauth2.googleapis.com/token"),
});

/** Never throws and never echoes the file, its path or its content: a bad setup is just "not configured". `envName` names the variable holding the key file path. */
export function loadServiceKey(envName: string, env: Record<string, string | undefined>, readFile: (path: string) => string): GscConfig {
  const path = env[envName]?.trim();
  if (!path) return { configured: false, reason: `${envName} is not set` };
  let raw: unknown;
  try {
    raw = JSON.parse(readFile(path));
  } catch {
    return { configured: false, reason: `${envName} does not point to a readable JSON file` };
  }
  const parsed = keyFile.safeParse(raw);
  if (!parsed.success) return { configured: false, reason: `${envName} is not a service account key file` };
  return { configured: true, key: { clientEmail: parsed.data.client_email, privateKey: parsed.data.private_key, tokenUri: parsed.data.token_uri } };
}

export function loadGscConfig(env: Record<string, string | undefined>, readFile: (path: string) => string): GscConfig {
  return loadServiceKey(GSC_KEY_ENV, env, readFile);
}

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");

/** RS256 JWT for the service-account bearer grant. `nowSec` is injectable for tests. */
export function signJwt(key: GscKey, nowSec = Math.floor(Date.now() / 1000), scope: string = GSC_SCOPE): string {
  const input = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: key.clientEmail, scope, aud: key.tokenUri, iat: nowSec, exp: nowSec + 3600 })}`;
  const sig = createSign("RSA-SHA256").update(input).sign(key.privateKey).toString("base64url");
  return `${input}.${sig}`;
}

const tokenResponse = z.object({ access_token: z.string().min(1) });

export async function getAccessToken(key: GscKey, transport: GscTransport, nowSec?: number, scope: string = GSC_SCOPE): Promise<string> {
  const body = new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signJwt(key, nowSec, scope) }).toString();
  const res = await transport({ url: key.tokenUri, method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body });
  // The error text can echo request details, so only the status is reported.
  if (res.status !== 200) throw new Error(`Google token request failed (status ${res.status})`);
  let json: unknown;
  try {
    json = JSON.parse(res.body);
  } catch {
    throw new Error("Google token response was not JSON");
  }
  const parsed = tokenResponse.safeParse(json);
  if (!parsed.success) throw new Error("Google token response had no access token");
  return parsed.data.access_token;
}
