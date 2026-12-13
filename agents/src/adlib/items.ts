import { z } from "zod";
import { competitorKey } from "../visibility/competitor-key";
import { slug } from "../visibility/names";
import { AdRecordSchema, type AdLibrary, type AdRecord } from "./types";

/**
 * Queue 6: ad records to "competitor ads: hooks, offers, how long they run" items, one per competitor. Pure (no I/O, no clock), so it
 * can feed competitor changes and the digest later; nothing calls it yet and no UI shows it. Ad text is untrusted: an item keeps only
 * short phrases (never the full ad), and whoever wires it must still pass it through `admitEvidence` and the injection scan.
 */

const MAX_WORDS = 12;
const MAX_CHARS = 90;

/** The first sentence of an ad line, at most 12 words and 90 characters; null when nothing readable is left. */
export function shortPhrase(text: string | null | undefined): string | null {
  if (!text) return null;
  const first = text.trim().split(/[.!?](?:\s+|$)(?=\S)/)[0]!.trim();
  let out = first.split(/\s+/).slice(0, MAX_WORDS).join(" ");
  if (out.length > MAX_CHARS) {
    const cut = out.slice(0, MAX_CHARS);
    const space = cut.lastIndexOf(" ");
    out = space > 0 ? cut.slice(0, space) : cut;
  }
  out = out.replace(/[\s,;:–—-]+$/, "");
  return /[\p{L}\p{N}]/u.test(out) ? out : null;
}

/** Phrases that differ only in case or punctuation count as one. */
const phraseKey = (p: string) => p.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();

const OptionsSchema = z.strictObject({
  competitors: z.array(z.strictObject({ name: z.string().trim().min(1).max(200), domain: z.string().max(300).optional() })).max(200).optional(),
  minAds: z.number().int().min(1).max(1000).default(3),
  topN: z.number().int().min(1).max(20).default(3),
});
export type CompetitorAdOptions = z.input<typeof OptionsSchema>;

export type PhraseCount = { text: string; count: number };
export type CompetitorAdsItem = {
  kind: "competitor_ads";
  /** The same key the rest of the product uses for a competitor (`competitorKey`). */
  competitor: string;
  advertiser: string;
  ads: number;
  /** Ads the library still reports as running on the as-of day. */
  active: number;
  hooks: PhraseCount[];
  offers: PhraseCount[];
  runLength: { longestDays: number; medianDays: number; label: "Hypothesis"; note: string };
  libraries: AdLibrary[];
  regions: string[];
  firstSeen: string;
  lastSeen: string;
  /** Up to 5 ads behind the item, longest run first. */
  evidence: { library: AdLibrary; adId: string; sourceUrl: string }[];
  /** False when the competitor has fewer ads than `minAds`: show it as thin, not as a pattern. */
  sufficient: boolean;
};
export type CompetitorAdsResult = {
  items: CompetitorAdsItem[];
  /** Numbers only, never text, so they are safe to log. */
  counts: { records: number; invalid: number; duplicates: number; unmatched: number };
};

const RUN_NOTE = "a long run is a hint, not proof it works";
const MAX_EVIDENCE = 5;

function topPhrases(texts: (string | null)[], topN: number): PhraseCount[] {
  const groups = new Map<string, PhraseCount>();
  for (const t of texts) {
    const p = shortPhrase(t);
    if (!p) continue;
    const k = phraseKey(p);
    if (!k) continue;
    const g = groups.get(k);
    if (g) g.count++;
    else groups.set(k, { text: p, count: 1 });
  }
  return [...groups.entries()]
    .sort(([ka, a], [kb, b]) => b.count - a.count || (ka < kb ? -1 : ka > kb ? 1 : 0))
    .slice(0, topN)
    .map(([, g]) => ({ ...g }));
}

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2);
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function toItem(competitor: string, advertiser: string, ads: AdRecord[], minAds: number, topN: number): CompetitorAdsItem {
  const days = ads.map((a) => a.runDays).sort((a, b) => a - b);
  const longestFirst = [...ads].sort((a, b) => b.runDays - a.runDays || byText(a.library, b.library) || byText(a.adId, b.adId));
  return {
    kind: "competitor_ads",
    competitor,
    advertiser,
    ads: ads.length,
    active: ads.filter((a) => a.stillRunning).length,
    hooks: topPhrases(ads.map((a) => a.hook), topN),
    offers: topPhrases(ads.map((a) => a.offer), topN),
    runLength: { longestDays: days[days.length - 1]!, medianDays: median(days), label: "Hypothesis", note: RUN_NOTE },
    libraries: [...new Set(ads.map((a) => a.library))].sort(byText),
    regions: [...new Set(ads.flatMap((a) => a.region))].sort(byText),
    firstSeen: ads.map((a) => a.firstSeen).sort(byText)[0]!,
    lastSeen: ads.map((a) => a.lastSeen).sort(byText).at(-1)!,
    evidence: longestFirst.slice(0, MAX_EVIDENCE).map((a) => ({ library: a.library, adId: a.adId, sourceUrl: a.sourceUrl })),
    sufficient: ads.length >= minAds,
  };
}

/**
 * Groups valid, de-duplicated ad records by competitor and summarises each group. With `competitors`, only those are kept (matched on the
 * advertiser name against each competitor's name or key) and keyed by `competitorKey(competitor)`; the rest count as `unmatched`.
 */
export function competitorAdItems(records: readonly unknown[], options: CompetitorAdOptions = {}): CompetitorAdsResult {
  const { competitors, minAds, topN } = OptionsSchema.parse(options);
  const counts = { records: records.length, invalid: 0, duplicates: 0, unmatched: 0 };

  const lookup = new Map<string, { key: string; name: string }>();
  for (const c of competitors ?? []) {
    const target = { key: competitorKey(c), name: c.name };
    for (const k of [slug(c.name), target.key]) if (!lookup.has(k)) lookup.set(k, target);
  }

  const seen = new Set<string>();
  const groups = new Map<string, { advertiser: string; ads: AdRecord[] }>();
  for (const raw of records) {
    const parsed = AdRecordSchema.safeParse(raw);
    if (!parsed.success) { counts.invalid++; continue; }
    const r = parsed.data;
    const id = `${r.library}\u0000${r.adId}`;
    if (seen.has(id)) { counts.duplicates++; continue; }
    seen.add(id);

    const own = competitorKey(r.advertiser);
    let key = own;
    let name = r.advertiser;
    if (competitors) {
      const hit = lookup.get(own) ?? lookup.get(slug(r.advertiser));
      if (!hit) { counts.unmatched++; continue; }
      ({ key, name } = hit);
    }
    const g = groups.get(key);
    if (g) g.ads.push(r);
    else groups.set(key, { advertiser: name, ads: [r] });
  }

  const items = [...groups.entries()]
    .map(([key, g]) => toItem(key, g.advertiser, g.ads, minAds, topN))
    .sort((a, b) => b.ads - a.ads || byText(a.competitor, b.competitor));
  return { items, counts };
}
