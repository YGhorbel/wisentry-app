import { AI_CRAWLERS } from "../sources";

/** Map from bot name (CrawlerEntry.bot) to the CIDRs the vendor publishes for it. A missing bot means "no ranges known". */
export type RangeMap = Record<string, readonly string[]>;

/** Injected so tests never touch the network. Throws or rejects on any failure. */
export type FetchJson = (url: string) => Promise<unknown>;

/** Pure: the vendor shape `{ prefixes: [{ ipv4Prefix } | { ipv6Prefix }] }` (Google, OpenAI, Anthropic). Ignores anything else. */
export function parseVendorRanges(json: unknown): string[] {
  const prefixes = (json as { prefixes?: unknown } | null)?.prefixes;
  if (!Array.isArray(prefixes)) return [];
  const out: string[] = [];
  for (const p of prefixes) {
    if (!p || typeof p !== "object") continue;
    const { ipv4Prefix, ipv6Prefix } = p as { ipv4Prefix?: unknown; ipv6Prefix?: unknown };
    if (typeof ipv4Prefix === "string") out.push(ipv4Prefix);
    else if (typeof ipv6Prefix === "string") out.push(ipv6Prefix);
  }
  return out;
}

/** Fetch each distinct URL once through the injected function. A failed or empty file leaves its bots without ranges (claimed only). */
export async function loadRanges(sources: readonly { bot: string; url: string }[], fetchJson: FetchJson): Promise<RangeMap> {
  const byUrl = new Map<string, string[]>();
  for (const url of new Set(sources.map((s) => s.url))) {
    try {
      byUrl.set(url, parseVendorRanges(await fetchJson(url)));
    } catch {
      byUrl.set(url, []);
    }
  }
  const map: RangeMap = {};
  for (const s of sources) {
    const cidrs = byUrl.get(s.url) ?? [];
    if (cidrs.length > 0) map[s.bot] = cidrs;
  }
  return map;
}

/** The ranges for every AI_CRAWLERS entry that names an ipRangesUrl. */
export function rangesFromVendorFiles(fetchJson: FetchJson): Promise<RangeMap> {
  const sources = AI_CRAWLERS.flatMap((e) => (e.ipRangesUrl ? [{ bot: e.bot, url: e.ipRangesUrl }] : []));
  return loadRanges(sources, fetchJson);
}
