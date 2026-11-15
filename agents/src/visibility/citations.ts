import type { AnswerRow, Entity } from "./types";

/**
 * V3-a: what the answer engines cited. Pure functions over stored answers (no model, no network); the numbers are counted, never estimated.
 * A citation is one URL an engine attached to one answer. Scope: answers with status ok, inside the window.
 */

export const CITATION_CATEGORIES = ["brand", "competitor", "social", "institutional", "reviews", "other"] as const;
export type CitationCategory = (typeof CITATION_CATEGORIES)[number];

// Fixed lists on purpose. A domain that is on none of them is "other": we do not guess. "Editorial" (news and review magazines) is not
// here because we have no source list for it yet; those domains show as "other" until one is added.
const SOCIAL = new Set(["reddit.com", "youtube.com", "youtu.be", "x.com", "twitter.com", "facebook.com", "instagram.com", "tiktok.com", "linkedin.com", "quora.com", "pinterest.com", "threads.net"]);
const REVIEWS = new Set(["trustpilot.com", "g2.com", "capterra.com", "getapp.com", "softwareadvice.com", "yelp.com", "tripadvisor.com", "sitejabber.com", "producthunt.com"]);
const INSTITUTIONAL = new Set(["wikipedia.org", "who.int", "europa.eu", "un.org", "oecd.org", "worldbank.org"]);
const INSTITUTIONAL_TLD = /(^|\.)(gov|edu|mil)(\.[a-z]{2})?$/;

const onList = (domain: string, list: Set<string>): boolean => {
  for (const d of list) if (domain === d || domain.endsWith(`.${d}`)) return true;
  return false;
};
export const matchesEntity = (domain: string, e: Entity): boolean => e.domains.some((d) => domain === d || domain.endsWith(`.${d}`));

/** The category of one cited domain. The brand and competitor lists come from the project's tracked entities. */
export function categoryOf(domain: string, entities: Entity[]): CitationCategory {
  const d = domain.toLowerCase().replace(/^www\./, "");
  if (entities.some((e) => e.kind === "brand" && matchesEntity(d, e))) return "brand";
  if (entities.some((e) => e.kind === "competitor" && matchesEntity(d, e))) return "competitor";
  if (onList(d, SOCIAL)) return "social";
  if (onList(d, REVIEWS)) return "reviews";
  if (onList(d, INSTITUTIONAL) || INSTITUTIONAL_TLD.test(d)) return "institutional";
  return "other";
}

export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The window of `rangeDays` days ending on `today` (inclusive), and the window of the same length right before it. */
export function windows(today: string, rangeDays: number): { from: string; prevFrom: string } {
  return { from: addDays(today, -(rangeDays - 1)), prevFrom: addDays(today, -(2 * rangeDays - 1)) };
}

export type CitationDomainRow = { domain: string; count: number; share: number; category: CitationCategory; changePercent: number | null; exampleTitle?: string };
export type CitationUrlRow = { url: string; title: string; domain: string; count: number; category: CitationCategory; promptCount: number; avgPosition: number; isNew: boolean };
export type CitationRollup = {
  window: { from: string; to: string; days: number };
  answers: number;
  answersWithCitations: number;
  total: number;
  domains: CitationDomainRow[];
  urls: CitationUrlRow[];
  categories: { key: CitationCategory; count: number; share: number }[];
  byDay: { day: string; count: number }[];
  /** Citations per day and category, for the share-by-category chart. Only days with citations appear. */
  byDayCategory: { day: string; counts: Record<CitationCategory, number> }[];
};

const round = (n: number, places: number): number => { const f = 10 ** places; return Math.round(n * f) / f; };

type Acc = { count: number; title?: string; domain: string; prompts: Set<string>; positionSum: number };

/**
 * Count citations per domain and URL for the window ending on `today`, with the change against the previous window of equal length.
 * `changePercent` is null when the domain had no citations before (a percentage of zero is not defined). `isNew` marks a URL absent from the previous window.
 */
export function citationRollup(answers: AnswerRow[], entities: Entity[], opts: { today: string; rangeDays: number; maxDomains?: number; maxUrls?: number }): CitationRollup {
  const { from, prevFrom } = windows(opts.today, opts.rangeDays);
  const ok = answers.filter((a) => a.status === "ok");
  const current = ok.filter((a) => a.day >= from && a.day <= opts.today);
  const previous = ok.filter((a) => a.day >= prevFrom && a.day < from);

  const domains = new Map<string, Acc>();
  const urls = new Map<string, Acc>();
  const days = new Map<string, number>();
  const dayCats = new Map<string, Record<CitationCategory, number>>();
  let total = 0;
  let withCitations = 0;
  for (const a of current) {
    if (a.citations.length > 0) withCitations++;
    for (const c of a.citations) {
      total++;
      days.set(a.day, (days.get(a.day) ?? 0) + 1);
      const dc = dayCats.get(a.day) ?? Object.fromEntries(CITATION_CATEGORIES.map((k) => [k, 0])) as Record<CitationCategory, number>;
      dc[categoryOf(c.domain, entities)]++;
      dayCats.set(a.day, dc);
      const d = domains.get(c.domain) ?? { count: 0, domain: c.domain, prompts: new Set<string>(), positionSum: 0 };
      d.count++;
      d.title ??= c.title;
      domains.set(c.domain, d);
      const u = urls.get(c.url) ?? { count: 0, domain: c.domain, title: c.title, prompts: new Set<string>(), positionSum: 0 };
      u.count++;
      u.prompts.add(a.promptId);
      u.positionSum += c.index + 1;
      u.title ??= c.title;
      urls.set(c.url, u);
    }
  }

  const prevDomains = new Map<string, number>();
  const prevUrls = new Set<string>();
  for (const a of previous) for (const c of a.citations) { prevDomains.set(c.domain, (prevDomains.get(c.domain) ?? 0) + 1); prevUrls.add(c.url); }

  const domainRows: CitationDomainRow[] = [...domains.entries()]
    .map(([domain, d]) => {
      const before = prevDomains.get(domain) ?? 0;
      return {
        domain, count: d.count, share: total ? round(d.count / total, 4) : 0, category: categoryOf(domain, entities),
        changePercent: before > 0 ? Math.round(((d.count - before) / before) * 100) : null,
        ...(d.title ? { exampleTitle: d.title } : {}),
      };
    })
    .sort((x, y) => y.count - x.count || x.domain.localeCompare(y.domain))
    .slice(0, opts.maxDomains ?? 50);

  const urlRows: CitationUrlRow[] = [...urls.entries()]
    .map(([url, u]) => ({
      url, title: u.title ?? u.domain, domain: u.domain, count: u.count, category: categoryOf(u.domain, entities),
      promptCount: u.prompts.size, avgPosition: round(u.positionSum / u.count, 1), isNew: !prevUrls.has(url),
    }))
    .sort((x, y) => y.count - x.count || x.url.localeCompare(y.url))
    .slice(0, opts.maxUrls ?? 100);

  // Categories count every citation of the window (not just the rows kept above).
  const byCategory = new Map<CitationCategory, number>(CITATION_CATEGORIES.map((k) => [k, 0]));
  for (const [domain, d] of domains) { const k = categoryOf(domain, entities); byCategory.set(k, (byCategory.get(k) ?? 0) + d.count); }

  return {
    window: { from, to: opts.today, days: opts.rangeDays },
    answers: current.length, answersWithCitations: withCitations, total,
    domains: domainRows, urls: urlRows,
    categories: CITATION_CATEGORIES.map((key) => ({ key, count: byCategory.get(key) ?? 0, share: total ? round((byCategory.get(key) ?? 0) / total, 4) : 0 })),
    byDay: [...days.entries()].map(([day, count]) => ({ day, count })).sort((x, y) => x.day.localeCompare(y.day)),
    byDayCategory: [...dayCats.entries()].map(([day, counts]) => ({ day, counts })).sort((x, y) => x.day.localeCompare(y.day)),
  };
}
