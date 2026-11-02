import { createHash } from "node:crypto";

/**
 * The visitor's IP from CloudFront's `cloudfront-viewer-address` header ("ip:port"; IPv6 may be bracketed).
 * Only CloudFront can reach the load balancer, so this header is trusted; `x-forwarded-for` is not.
 */
export function clientIp(headers: Headers): string | null {
  const raw = headers.get("cloudfront-viewer-address")?.trim();
  if (!raw) return null;
  const bracketed = /^\[([^\]]+)\]:\d+$/.exec(raw);
  if (bracketed) return bracketed[1];
  const cut = raw.lastIndexOf(":");
  return cut > 0 ? raw.slice(0, cut) : raw;
}

/** Salted hash so the rate-limit table never stores raw IPs. */
export function hashIp(ip: string | null, salt: string): string {
  return createHash("sha256").update(`${salt}:${ip ?? "unknown"}`).digest("hex");
}
