/**
 * Bing Webmaster Tools API access. The API takes a plain API key in the `apikey` query parameter, so there is no OAuth flow.
 * Docs: https://learn.microsoft.com/en-us/bingwebmaster/getting-access (key) and
 * https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi (methods).
 * The key sits in the URL, so it must never be logged, thrown in a message or stored: callers report only the status code.
 */
export const BING_KEY_ENV = "BING_WEBMASTER_KEY";

/** The one place network happens. Tests pass a fake; the real one wraps fetch. */
export type BingTransport = (req: { url: string; method: "GET"; headers: Record<string, string> }) => Promise<{ status: number; body: string }>;

export const fetchTransport: BingTransport = async (r) => {
  const res = await fetch(r.url, { method: r.method, headers: r.headers, signal: AbortSignal.timeout(30_000) });
  return { status: res.status, body: await res.text() };
};

export type BingConfig = { configured: true; apiKey: string } | { configured: false; reason: string };

export function loadBingConfig(env: Record<string, string | undefined>): BingConfig {
  const apiKey = env[BING_KEY_ENV]?.trim();
  if (!apiKey) return { configured: false, reason: `${BING_KEY_ENV} is not set` };
  return { configured: true, apiKey };
}
