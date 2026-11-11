import { isIP } from "node:net";
import { isPublicAddress } from "./ssrf";

export type GuardVerdict = { ok: true } | { ok: false; reason: "invalid_url" | "blocked_address" };
export type Lookup = (host: string) => Promise<string[]>;

/**
 * Checked for the page URL AND for every request the browser makes (redirects, scripts, XHR): http(s) on 80/443 only,
 * no credentials, every address the host resolves to must be public. Anything unclear is refused.
 */
export async function checkRequestUrl(raw: string, lookup: Lookup): Promise<GuardVerdict> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, reason: "invalid_url" };
  if (u.username || u.password) return { ok: false, reason: "invalid_url" };
  if (u.port !== "" && u.port !== "80" && u.port !== "443") return { ok: false, reason: "invalid_url" };
  const host = u.hostname.replace(/^\[|\]$/g, "");
  // Names that only make sense on a private network are refused whatever DNS says.
  if (/^(localhost|.*\.(localhost|local|internal|lan|home|corp|intranet))$/i.test(host)) return { ok: false, reason: "blocked_address" };
  let ips: string[];
  if (isIP(host)) ips = [host];
  else {
    try {
      ips = await lookup(host);
    } catch {
      return { ok: false, reason: "blocked_address" };
    }
  }
  if (ips.length === 0 || !ips.every(isPublicAddress)) return { ok: false, reason: "blocked_address" };
  return { ok: true };
}

const ALLOWED = new Set(["document", "stylesheet", "script", "xhr", "fetch"]);
/** Images, media, fonts, sockets and the rest are not needed to read the text and only cost bandwidth and attack surface. */
export const isAllowedResourceType = (type: string) => ALLOWED.has(type);
