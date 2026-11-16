/**
 * P8: one manifest entry per feed, with the result of its terms check. A feed is read only when `termsStatus` is `cleared`, and the manifest refuses
 * platforms we never read, whatever their terms say (rule R5: no Reddit, no X, no platform that restricts it, even for tests).
 */
export type TermsStatus = "cleared" | "pending" | "blocked";
export type FeedEntry = { id: string; url: string; termsStatus: TermsStatus; /** YYYY-MM-DD of the check that set `cleared` or `blocked`. */ termsCheckedOn?: string; note?: string };

/** Hosts (and their subdomains) that a feed may never come from. */
export const BANNED_HOSTS = ["reddit.com", "redd.it", "x.com", "twitter.com", "t.co", "linkedin.com", "facebook.com", "instagram.com", "tiktok.com"] as const;
const hostOf = (url: string): string | undefined => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return undefined; } };
export const isBannedHost = (url: string): boolean => { const h = hostOf(url); return !h || BANNED_HOSTS.some((b) => h === b || h.endsWith(`.${b}`)); };

/** Why a feed cannot be read now, as a reason id (`reasons.ts`), or undefined when it can. */
export function feedRefusal(f: FeedEntry): "feed_platform_banned" | "feed_terms_blocked" | undefined {
  if (isBannedHost(f.url)) return "feed_platform_banned";
  return f.termsStatus === "cleared" ? undefined : "feed_terms_blocked";
}

/** Checks a manifest when it loads: https only, no banned host, unique ids, and a cleared feed needs the date of its check. Throws on the first problem (a bad manifest is a deploy mistake, not a runtime case). */
export function loadManifest(entries: FeedEntry[]): FeedEntry[] {
  const seen = new Set<string>();
  for (const f of entries) {
    if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(f.id)) throw new Error(`feed id "${f.id}" is not a lowercase slug`);
    if (seen.has(f.id)) throw new Error(`feed id "${f.id}" appears twice`);
    seen.add(f.id);
    if (!f.url.startsWith("https://")) throw new Error(`feed ${f.id} must be an https address`);
    if (isBannedHost(f.url)) throw new Error(`feed ${f.id} is on a platform we never read (rule R5)`);
    if (f.termsStatus === "cleared" && !/^\d{4}-\d{2}-\d{2}$/.test(f.termsCheckedOn ?? "")) throw new Error(`feed ${f.id} is cleared without the date of its terms check`);
  }
  return entries;
}

/**
 * The feeds this deployment may read. Empty on purpose: a feed is added here only after the founder has read its terms and robots.txt, with the date.
 * Example: { id: "example-news", url: "https://news.example/feed.xml", termsStatus: "cleared", termsCheckedOn: "2026-12-01" }
 */
export const FEED_MANIFEST: FeedEntry[] = loadManifest([]);
