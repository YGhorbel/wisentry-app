/** Dashboard IA: GEO sections + dedicated SEO. Old flat routes redirect here. */

export const SECTION_IDS = ["mentions", "answers", "sources", "searches", "seo"] as const;
export type SectionId = (typeof SECTION_IDS)[number];

export type SectionTab = {
  value: string;
  label: string;
  /** Only shown when a prompt is scoped via `?prompt=` */
  promptOnly?: boolean;
};

export type SectionDef = {
  id: SectionId;
  title: string;
  href: string;
  subtitle: string;
  info: string;
  tabs: SectionTab[];
  defaultTab: string;
};

export const SECTIONS: Record<SectionId, SectionDef> = {
  mentions: {
    id: "mentions",
    title: "Mentions",
    href: "/dashboard/mentions",
    subtitle: "How often AI answers mention your brand — alone and versus competitors.",
    info: "Visibility counts runs that mention you. Share of voice is your mentions over all tracked-brand mentions. Sample data.",
    defaultTab: "visibility",
    tabs: [
      { value: "visibility", label: "Visibility" },
      { value: "share", label: "Share of Voice" },
      { value: "runs", label: "Mention Runs", promptOnly: true },
    ],
  },
  answers: {
    id: "answers",
    title: "Answers",
    href: "/dashboard/answers",
    subtitle: "Sentiment labels and the full answer text engines returned.",
    info: "Sentiment is the label plus a supporting quote. Responses are the complete answer text. Sample data.",
    defaultTab: "sentiment",
    tabs: [
      { value: "sentiment", label: "Sentiment" },
      { value: "responses", label: "Responses" },
    ],
  },
  sources: {
    id: "sources",
    title: "Sources",
    href: "/dashboard/sources",
    subtitle: "Citation breakdown and opportunities from source coverage gaps.",
    info: "Citations are the same records Opportunities are derived from. Totals share one source of truth. Sample data.",
    defaultTab: "citations",
    tabs: [
      { value: "citations", label: "Citations" },
      { value: "opportunities", label: "Opportunities" },
    ],
  },
  searches: {
    id: "searches",
    title: "Searches",
    href: "/dashboard/searches",
    subtitle: "Web queries engines run before they write an answer.",
    info: "Query fan-out and prompt-level web queries are the same underlying searches. Sample data.",
    defaultTab: "fanout",
    tabs: [
      { value: "fanout", label: "Query Fan-Out" },
      { value: "web-queries", label: "Web Queries", promptOnly: true },
      { value: "prompt-research", label: "Prompt research" },
    ],
  },
  seo: {
    id: "seo",
    title: "SEO",
    href: "/dashboard/seo",
    subtitle: "Organic search performance, keywords, pages, technical health, and backlinks.",
    info: "Sample Search Console–style figures for the demo brand. Connect GSC / Bing for live data. Sample data.",
    defaultTab: "performance",
    tabs: [
      { value: "performance", label: "Search Performance" },
      { value: "keywords", label: "Keywords" },
      { value: "pages", label: "Pages" },
      { value: "technical", label: "Technical SEO" },
      { value: "ai-access", label: "AI access" },
      { value: "backlinks", label: "Backlinks" },
    ],
  },
};

/** Old standalone paths → section + tab. */
export const LEGACY_REDIRECTS: Record<string, { section: SectionId; tab: string }> = {
  "/dashboard/visibility": { section: "mentions", tab: "visibility" },
  "/dashboard/share-of-voice": { section: "mentions", tab: "share" },
  "/dashboard/sentiment": { section: "answers", tab: "sentiment" },
  "/dashboard/responses": { section: "answers", tab: "responses" },
  "/dashboard/citations": { section: "sources", tab: "citations" },
  "/dashboard/opportunities": { section: "sources", tab: "opportunities" },
  "/dashboard/query-fan-out": { section: "searches", tab: "fanout" },
};

export function sectionHref(section: SectionId, tab?: string, promptId?: string | null) {
  const def = SECTIONS[section];
  const params = new URLSearchParams();
  if (tab && tab !== def.defaultTab) params.set("tab", tab);
  if (promptId) params.set("prompt", promptId);
  const qs = params.toString();
  return qs ? `${def.href}?${qs}` : def.href;
}

export function parseSectionTab(section: SectionId, raw: string | null) {
  const def = SECTIONS[section];
  if (raw && def.tabs.some((t) => t.value === raw)) return raw;
  return def.defaultTab;
}

const SAMPLE_NOTE = " Sample data.";

/** A section's info text. Live data drops the trailing "Sample data." note; sample mode keeps it. */
export function sectionInfo(section: SectionId, isSample: boolean) {
  const info = SECTIONS[section].info;
  return !isSample && info.endsWith(SAMPLE_NOTE) ? info.slice(0, -SAMPLE_NOTE.length) : info;
}

/** The label on a live answer that came from the dev stub, not a real AI engine. Change the wording here. */
export const TEST_ANSWER_LABEL = "Test answer";

/** The dev stub answers with this model version (agents/src/visibility/target-stub.ts). */
export const STUB_MODEL_VERSION = "stub-1";
