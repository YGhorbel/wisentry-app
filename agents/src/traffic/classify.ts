import { AI_CRAWLERS, AI_REFERRERS, type CrawlerPurpose, type ReferrerEntry } from "./sources";

/**
 * A14: AI crawler and AI referral counts, pure code. Counts only: the output never carries an IP, a raw line,
 * a user agent string or a referrer. Crawler counts are "claimed" (the user agent says so) unless ipVerified.
 */
export type AiHit = {
  /** ISO time or Date of the hit. */
  at: string | Date;
  /** Page path. Any query string or fragment is dropped. */
  path: string;
  userAgent?: string;
  referrer?: string;
  utmSource?: string;
  /** True only when the caller checked the source IP against the vendor's ranges (see ipInRanges). */
  ipVerified?: boolean;
};

export type CrawlerRow = { day: string; path: string; kind: "crawler"; vendor: string; name: string; purpose: CrawlerPurpose; claimed: number; verified: number };
export type ReferralRow = { day: string; path: string; kind: "referral"; vendor: string; name: string; visits: number };
/** Dashboard contract: one row per day, page, kind and bot or assistant. */
export type AiTrafficRow = CrawlerRow | ReferralRow;

export type CrawlerMatch = { vendor: string; bot: string; purpose: CrawlerPurpose };
export type ReferralMatch = { vendor: string; assistant: string };

// Longest token first, so "claude-searchbot" is tried before any shorter token it could contain.
const CRAWLERS_BY_LENGTH = [...AI_CRAWLERS].sort((a, b) => b.token.length - a.token.length);

export function classifyCrawler(userAgent: string | undefined): CrawlerMatch | null {
  if (!userAgent) return null;
  const ua = userAgent.toLowerCase();
  const m = CRAWLERS_BY_LENGTH.find((e) => ua.includes(e.token));
  return m ? { vendor: m.vendor, bot: m.bot, purpose: m.purpose } : null;
}

function hostOf(referrer: string): string | null {
  try {
    return new URL(referrer).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function classifyReferral(
  input: { referrer?: string; utmSource?: string },
  list: readonly ReferrerEntry[] = AI_REFERRERS,
): ReferralMatch | null {
  const host = input.referrer ? hostOf(input.referrer) : null;
  const utm = input.utmSource?.trim().toLowerCase();
  for (const e of list) {
    if (host && e.hosts.some((h) => host === h || host.endsWith(`.${h}`))) return { vendor: e.vendor, assistant: e.assistant };
    if (utm && e.utmSources.includes(utm)) return { vendor: e.vendor, assistant: e.assistant };
  }
  return null;
}

/* ---- IP range check: CIDR, IPv4 and IPv6. Returns a boolean; the caller drops the IP. ---- */

function parseV4(s: string): bigint | null {
  const p = s.split(".");
  if (p.length !== 4) return null;
  let n = 0n;
  for (const part of p) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return null;
    n = (n << 8n) | BigInt(part);
  }
  return n;
}

function parseV6(s: string): bigint | null {
  if (!s.includes(":") || s.includes(":::")) return null;
  const dbl = s.split("::");
  if (dbl.length > 2) return null;
  const groups = (x: string): string[] | null => (x === "" ? [] : x.split(":"));
  const head = groups(dbl[0]);
  const tail = dbl.length === 2 ? groups(dbl[1]) : [];
  if (!head || !tail) return null;
  const all = [...head, ...tail];
  if (dbl.length === 1 ? all.length !== 8 : all.length > 7) return null;
  const full = dbl.length === 2 ? [...head, ...Array<string>(8 - all.length).fill("0"), ...tail] : head;
  let n = 0n;
  for (const g of full) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    n = (n << 16n) | BigInt(parseInt(g, 16));
  }
  return n;
}

function parseIp(s: string): { v: 4 | 6; n: bigint } | null {
  const v4 = parseV4(s);
  if (v4 !== null) return { v: 4, n: v4 };
  const v6 = parseV6(s);
  return v6 !== null ? { v: 6, n: v6 } : null;
}

export function ipInRanges(ip: string, cidrs: readonly string[]): boolean {
  const addr = parseIp(ip.trim());
  if (!addr) return false;
  const width = addr.v === 4 ? 32 : 128;
  for (const cidr of cidrs) {
    const [base, bitsRaw, extra] = cidr.trim().split("/");
    if (extra !== undefined || bitsRaw === undefined || !/^\d{1,3}$/.test(bitsRaw)) continue;
    const net = parseIp(base);
    const bits = Number(bitsRaw);
    if (!net || net.v !== addr.v || bits > width) continue;
    const shift = BigInt(width - bits);
    if (addr.n >> shift === net.n >> shift) return true;
  }
  return false;
}

/* ---- Aggregation ---- */

const cleanPath = (p: string): string => {
  const cut = p.split(/[?#]/)[0] || "/";
  return cut.startsWith("/") ? cut : `/${cut}`;
};

export function aggregateAiTraffic(hits: readonly AiHit[], opts: { referrers?: readonly ReferrerEntry[] } = {}): AiTrafficRow[] {
  const rows = new Map<string, AiTrafficRow>();
  for (const h of hits) {
    const t = new Date(h.at);
    if (Number.isNaN(t.getTime())) continue;
    const day = t.toISOString().slice(0, 10);
    const path = cleanPath(h.path);
    const bot = classifyCrawler(h.userAgent);
    if (bot) {
      const key = `c|${day}|${path}|${bot.vendor}|${bot.bot}`;
      let row = rows.get(key) as CrawlerRow | undefined;
      if (!row) rows.set(key, (row = { day, path, kind: "crawler", vendor: bot.vendor, name: bot.bot, purpose: bot.purpose, claimed: 0, verified: 0 }));
      if (h.ipVerified === true) row.verified++;
      else row.claimed++;
      continue;
    }
    const ref = classifyReferral(h, opts.referrers);
    if (!ref) continue;
    const key = `r|${day}|${path}|${ref.vendor}|${ref.assistant}`;
    let row = rows.get(key) as ReferralRow | undefined;
    if (!row) rows.set(key, (row = { day, path, kind: "referral", vendor: ref.vendor, name: ref.assistant, visits: 0 }));
    row.visits++;
  }
  return [...rows.values()].sort((a, b) => a.day.localeCompare(b.day) || a.path.localeCompare(b.path) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}
