import type { Entity } from "../visibility/types";

/**
 * Watch presets for competitor pages (#177 item 3): pricing, changelog, homepage and integrations. A preset is a page kind plus URL
 * hints. It only suggests addresses on the competitor's own domain; nothing is watched until the user confirms one through
 * POST /page-watches, which runs the usual checks (https, competitor host, the 5-watch cap). The kind of a watch is read back from its
 * path, so no column or migration is needed.
 */
export const PAGE_KINDS = ["pricing", "changelog", "homepage", "integrations", "other"] as const;
export type PageKind = (typeof PAGE_KINDS)[number];
export type PresetKind = Exclude<PageKind, "other">;

export type Preset = { kind: PresetKind; label: string; /** Suggested paths, best first. */ paths: readonly string[]; /** Path segments that mark this kind. */ segments: readonly string[] };

export const PRESETS: readonly Preset[] = [
  { kind: "pricing", label: "Pricing", paths: ["/pricing", "/plans"], segments: ["pricing", "plans", "plan", "price", "prices"] },
  { kind: "changelog", label: "Changelog", paths: ["/changelog", "/release-notes"], segments: ["changelog", "release-notes", "releases", "whats-new", "updates"] },
  { kind: "homepage", label: "Homepage", paths: ["/"], segments: [] },
  { kind: "integrations", label: "Integrations", paths: ["/integrations", "/apps"], segments: ["integrations", "integration", "apps", "marketplace"] },
];

/** Up to this many path segments are read; a kind word deeper than that (a blog post about pricing) is not the page itself. */
const MAX_KIND_DEPTH = 2;

/** The page kind of a watched address, from its path only. A blog post or another page is "other". */
export function pageKindOf(url: string): PageKind {
  let path: string;
  try { path = new URL(url).pathname.toLowerCase(); } catch { return "other"; }
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 0) return "homepage";
  // A leading locale ("/en/pricing", "/fr-fr/plans") is skipped.
  const rest = /^[a-z]{2}(-[a-z]{2})?$/.test(parts[0]!) ? parts.slice(1) : parts;
  if (rest.length === 0) return "homepage";
  const head = rest[0]!;
  if (rest.length > MAX_KIND_DEPTH) return "other";
  for (const p of PRESETS) if (p.segments.includes(head)) return p.kind;
  return "other";
}

export type PresetSuggestion = { kind: PresetKind; label: string; urls: string[]; confirmed: false };
type SuggestEntity = Pick<Entity, "kind" | "domains" | "enabled">;

/** Suggested addresses per preset on the competitor's first domain. Never confirmed here. A brand, a disabled entity or no domain gives none. */
export function presetSuggestions(entity: SuggestEntity): PresetSuggestion[] {
  if (entity.kind !== "competitor" || entity.enabled === false) return [];
  const raw = entity.domains[0]?.trim().toLowerCase().replace(/^www\./, "");
  if (!raw || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(raw)) return [];
  return PRESETS.map((p) => ({ kind: p.kind, label: p.label, urls: p.paths.map((path) => `https://${raw}${path}`), confirmed: false as const }));
}
