import { z } from "zod";
import type { Pay } from "../listener/sources/types";

/**
 * Queue 6 (founder decision 2026-11-19, #178, #226): competitor ads read from official ad-library routes only, never scraped (R5).
 * Every official route returns commercial (non-political) ads only for ads served in the EU or EEA (DSA Art. 39), so the query and the
 * record are both limited to EEA countries. Ad text is untrusted third-party text: before it reaches a prompt or the ledger it goes
 * through `admitEvidence` and the injection scan (not wired yet). Nothing here logs; errors carry no URL, text or token.
 */
export const AD_LIBRARIES = ["google", "meta", "microsoft"] as const;
export type AdLibrary = (typeof AD_LIBRARIES)[number];
export type AdLibraryId = `adlib:${AdLibrary}`;

/** The 27 EU members plus Iceland, Liechtenstein and Norway (ISO 3166-1 alpha-2). The UK, Switzerland and Turkey are not in the EEA. */
export const EEA_COUNTRIES = [
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL",
  "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO",
] as const;
export type EeaCountry = (typeof EEA_COUNTRIES)[number];
const EEA = new Set<string>(EEA_COUNTRIES);
export const isEea = (code: string): boolean => EEA.has(code.toUpperCase());
/** EEA codes only, upper-cased, sorted and unique. */
export const eeaOnly = (codes: readonly string[]): string[] => [...new Set(codes.map((c) => c.toUpperCase()).filter((c) => EEA.has(c)))].sort();

const eeaCode = z.string().transform((c) => c.trim().toUpperCase()).refine((c) => EEA.has(c), "an EEA country code");

/** The boundary for every adapter: a query for a region outside the EEA is refused before any call. */
export const AdQuerySchema = z.strictObject({
  advertiser: z.string().trim().min(1).max(100),
  regions: z.array(eeaCode).min(1).max(EEA_COUNTRIES.length).transform((r) => [...new Set(r)].sort()),
  fromDate: z.iso.date().optional(),
});
export type AdQuery = z.output<typeof AdQuerySchema>;
export type AdQueryInput = z.input<typeof AdQuerySchema>;

const DAY_MS = 86_400_000;
/** A real calendar day (YYYY-MM-DD) from a date or a timestamp string, or undefined. */
export function toDay(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v.trim());
  if (!m) return undefined;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === m[0] ? m[0] : undefined;
}
/** Whole days from first to last, both included; undefined when last is before first. */
export function runDaysOf(first: string, last: string): number | undefined {
  const n = Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / DAY_MS) + 1;
  return Number.isFinite(n) && n >= 1 ? n : undefined;
}

const MAX_TEXT = 500;
/** Ad text as one plain line: control characters dropped, spaces collapsed, capped; null when empty or not a string. */
export function cleanAdText(v: unknown): string | null {
  if (typeof v !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const t = v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT).trim();
  return t || null;
}

const SECRET_PARAM = /(^|_)(access_?token|token|key|signature|sig)$/i;
// zod 4 still runs a refine after `z.url()` fails, so the refine must not throw on a malformed value.
const safeUrl = z.url().refine((u) => {
  if (!URL.canParse(u)) return false;
  const url = new URL(u);
  return url.protocol === "https:" && !url.username && !url.password && ![...url.searchParams.keys()].some((k) => SECRET_PARAM.test(k));
}, "an https link that carries no token");

/** One ad, the same shape from every library. `region` holds the EEA countries the library reports for it (at least one). */
export const AdRecordSchema = z.strictObject({
  library: z.enum(AD_LIBRARIES),
  adId: z.string().min(1).max(200),
  advertiser: z.string().trim().min(1).max(200),
  /** The headline or the opening line; null when the library returns no creative text (Google's dataset). */
  hook: z.string().min(1).max(MAX_TEXT).nullable(),
  offer: z.string().min(1).max(MAX_TEXT).nullable(),
  firstSeen: z.iso.date(),
  /** The last day shown, or the as-of day when the library reports no end date (`stillRunning`). */
  lastSeen: z.iso.date(),
  stillRunning: z.boolean(),
  runDays: z.number().int().min(1),
  region: z.array(eeaCode).min(1),
  sourceUrl: safeUrl,
}).superRefine((r, ctx) => {
  if (runDaysOf(r.firstSeen, r.lastSeen) !== r.runDays) ctx.addIssue({ code: "custom", path: ["runDays"], message: "runDays must match the dates" });
});
export type AdRecord = z.output<typeof AdRecordSchema>;

export type DropReason = "no_eea_region" | "bad_dates" | "bad_shape";
export type RawRecord = Omit<AdRecord, "runDays" | "firstSeen" | "lastSeen" | "region"> & { firstSeen: unknown; lastSeen: unknown; region: readonly string[] };

/** Every adapter's last step: EEA regions only, run length from the dates, then the strict schema. */
export function normaliseRecord(raw: RawRecord): { ok: true; record: AdRecord } | { ok: false; drop: DropReason } {
  const region = eeaOnly(raw.region);
  if (region.length === 0) return { ok: false, drop: "no_eea_region" };
  const firstSeen = toDay(raw.firstSeen);
  const lastSeen = toDay(raw.lastSeen);
  const runDays = firstSeen && lastSeen ? runDaysOf(firstSeen, lastSeen) : undefined;
  if (!firstSeen || !lastSeen || !runDays) return { ok: false, drop: "bad_dates" };
  const parsed = AdRecordSchema.safeParse({ ...raw, firstSeen, lastSeen, region, runDays });
  return parsed.success ? { ok: true, record: parsed.data } : { ok: false, drop: "bad_shape" };
}

/** Collects normalised records and the numbers of dropped ones (numbers only, never text). */
export function collect(raws: RawRecord[], counts: Record<string, number> = {}): AdSearchResult {
  const ads: AdRecord[] = [];
  for (const raw of raws) {
    const r = normaliseRecord(raw);
    if (r.ok) ads.push(r.record);
    else counts[`dropped_${r.drop}`] = (counts[`dropped_${r.drop}`] ?? 0) + 1;
  }
  return { ads, counts: { ...counts, ads: ads.length } };
}

export type AdSearchResult = { ads: AdRecord[]; counts: Record<string, number> };
export type AdCallOpts = { signal?: AbortSignal; /** Quoted before a paid call (Google's BigQuery route); false means nothing is sent. */ pay?: Pay };

/** The one interface every ad library implements. Adding or dropping a library never touches the items function. */
export interface AdLibraryAdapter {
  id: AdLibraryId;
  library: AdLibrary;
  /** True when its calls cost money; such calls are quoted through `opts.pay` first. */
  paid: boolean;
  /** Validates the query with `AdQuerySchema` before anything is sent. */
  search(q: AdQueryInput, opts?: AdCallOpts): Promise<AdSearchResult>;
}

export type AdLibRefusal = "not_configured" | "not_wired" | "host_banned";
/** Thrown before any call when an adapter may not run. Carries a reason id only. */
export class AdLibraryRefused extends Error {
  constructor(public readonly reason: AdLibRefusal) {
    super(`ad library refused: ${reason}`);
    this.name = "AdLibraryRefused";
  }
}

/** A GET returning parsed JSON. No default exists in `src`: a live transport is wired only after the founder approves the probe. */
export type JsonTransport = (url: string, init: { method: "GET"; headers: Record<string, string>; signal?: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;
