/**
 * Guards that keep the alpha script on the founder's own machine. Every URL it opens is localhost, and every address it signs in with
 * is on a `.test` domain (RFC 2606), so no page or email can reach a real host or a real person.
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** `raw` (an env value) or `fallback`, as an origin with no trailing slash. Throws unless it is http(s) on a localhost name. */
export function localUrl(raw: string | undefined, fallback: string): string {
  const value = raw?.trim() || fallback;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("e2e: the URL is not valid; it must be a local http URL such as http://localhost:3000");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("e2e: the URL must use http or https on a local host");
  if (url.username || url.password || !LOCAL_HOSTS.has(url.hostname)) throw new Error("e2e: the URL must point at a local host (localhost, 127.0.0.1 or [::1])");
  return url.origin;
}

/**
 * The same local server as `origin` (a localUrl result), reached as http://0.0.0.0:<port>, the "Network" address `next start` prints.
 * Browsers do not treat 0.0.0.0 as localhost, so a page there gets the CSP rules a LAN visitor gets (upgrade-insecure-requests).
 */
export function anyAddressOrigin(origin: string): string {
  const url = new URL(localUrl(origin, origin));
  url.hostname = "0.0.0.0";
  return url.origin;
}

const TEST_ADDRESS = /^[a-z0-9._+-]+@(?:[a-z0-9-]+\.)+test$/;

/** `raw` (an env value), lower-cased, or `founder-<runId>@example.test`, so each run signs in as a new founder with an empty project. */
export function testEmail(raw: string | undefined, runId: string): string {
  const value = (raw?.trim() || `founder-${runId}@example.test`).toLowerCase();
  if (!TEST_ADDRESS.test(value)) throw new Error("e2e: the sign-in address must be on a .test domain, for example founder@example.test");
  return value;
}
