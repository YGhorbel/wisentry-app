/** Labelled SAMPLE data for the Studio contract. Every title or text carries "[SAMPLE]"; nothing here is a claim about a real project. */
import { WIDGET_GROUPS, WIDGET_REGISTRY } from "@/lib/dashboard/widget-registry";
import { INTENTS } from "./intents";
import type { StudioShowable } from "./showable";
import type { PanelItem, StudioLibrary, StudioPlaygrounds, StudioPlugins, StudioSchedules, PlaygroundView } from "./types";

/**
 * Our own fixed question for each widget the Studio can draw (H28). Chips and follow-ups prefill these, and each one matches its own
 * widget in the intent map (tested), so the first tap never ends in "can't answer".
 */
export const ASK_PROMPTS: Readonly<Record<StudioShowable, string>> = {
  visibility: "Am I showing up in AI answers?",
  share: "Chart my share of voice",
  sentiment: "How do AI answers talk about me?",
  "competitor-changes": "What did competitors change?",
};

/**
 * Empty-playground starter chips (4 max, issue #129; #159 section 1). Three the Studio can answer, plus "What changed this week",
 * which shows the can't-answer state until a "What changed" widget is showable (founder, 2026-11-18). Prompts, not claims.
 */
export const STARTER_PROMPTS = [ASK_PROMPTS.visibility, ASK_PROMPTS.share, ASK_PROMPTS.sentiment, "What changed this week"] as const;

/**
 * The home's "You can also ask" row (#159 section 1): every group, linked by its lead intent id (`/studio?intent=<id>`), never by
 * question text. Opening the link only prefills the group's question; it never sends.
 */
export const ASK_GROUPS: readonly { intentId: string; label: string; question: string }[] = WIDGET_GROUPS.flatMap((g) => {
  const lead = INTENTS.find((i) => i.lead && WIDGET_REGISTRY[i.widgetId].group === g.id);
  return lead ? [{ intentId: lead.id, label: g.label, question: g.question }] : [];
});

/** The question a `?intent=` link prefills, or "" when the id is not a group's lead intent. */
export function questionForIntent(id: string | null | undefined): string {
  return ASK_GROUPS.find((g) => g.intentId === id)?.question ?? "";
}

const panelItem: PanelItem = {
  id: "pnl_sample0000000001", widgetId: "share", title: "[SAMPLE] Share of voice, 30 days",
  data: {
    range: 30, model: "all", total: 71,
    slices: [
      { name: "[SAMPLE] You", value: 18, share: 0.2535, isBrand: true },
      { name: "[SAMPLE] Competitor A", value: 31, share: 0.4366, isBrand: false },
      { name: "[SAMPLE] Competitor B", value: 22, share: 0.3099, isBrand: false },
    ],
  },
  source: { kind: "sample", label: "[SAMPLE] example visibility runs" }, refreshedAt: "2026-11-17T07:00:00.000Z", sample: true,
};

export const SAMPLE_PLAYGROUND: PlaygroundView & { sample: true } = {
  sample: true, id: "pg_sample00000000001", projectId: "prj_sample0000000001", title: "[SAMPLE] Share of voice check", pinned: false, updatedAt: "2026-11-17T07:05:00.000Z",
  messages: [
    { id: "msg_sample0000000001", role: "user", text: "[SAMPLE] Chart my share of voice against competitors.", createdAt: "2026-11-17T07:04:00.000Z", claimIds: [], resultCards: [] },
    {
      id: "msg_sample0000000002", role: "agent", text: "[SAMPLE] An example answer that would cite verified claims, with a chart opened in the panel.", createdAt: "2026-11-17T07:05:00.000Z",
      claimIds: ["clm_sample0000000000000"], resultCards: [{ id: "crd_sample0000000001", widgetId: "share", title: panelItem.title, panelItemId: panelItem.id }],
    },
  ],
  panelItems: [panelItem],
};

/** A fresh playground for a question asked on the Studio home (H28). Nothing is stored: it lives in the page until a reload. */
export const NEW_PLAYGROUND: PlaygroundView = {
  id: "pg_new", projectId: "session", title: "New playground", pinned: false, updatedAt: "2026-11-18T00:00:00.000Z", messages: [], panelItems: [],
};

export const SAMPLE_PLAYGROUNDS: StudioPlaygrounds = {
  sample: true,
  rows: [
    { id: SAMPLE_PLAYGROUND.id, title: SAMPLE_PLAYGROUND.title, pinned: false, updatedAt: SAMPLE_PLAYGROUND.updatedAt },
    { id: "pg_sample00000000002", title: "[SAMPLE] Weekly signals", pinned: true, updatedAt: "2026-11-16T09:00:00.000Z" },
  ],
};

export const SAMPLE_SCHEDULES: StudioSchedules = {
  sample: true,
  rows: [
    { job: "listener", kind: "system", label: "Listener", status: "on", nextRunAt: "2026-11-18T06:00:00.000Z" },
    { job: "visibility", kind: "system", label: "Visibility runs", status: "on", nextRunAt: "2026-11-18T07:00:00.000Z" },
    { job: "page_watch", kind: "system", label: "Page watch", status: "on", nextRunAt: "2026-11-18T08:00:00.000Z" },
    { job: "monitor", kind: "system", label: "Monitor", status: "on", nextRunAt: "2026-11-18T09:00:00.000Z" },
    { job: "seo_crawl", kind: "system", label: "SEO crawl", status: "off", nextRunAt: null },
    { job: "gsc_pull", kind: "system", label: "Search Console pull", status: "off", nextRunAt: null },
    { job: "bing_pull", kind: "system", label: "Bing Webmaster pull", status: "off", nextRunAt: null },
  ],
};

export const SAMPLE_PLUGINS: StudioPlugins = {
  sample: true,
  rows: [
    { id: "gsc", name: "Search Console", description: "Search queries and clicks for your site.", status: "not_configured" },
    { id: "bing", name: "Bing Webmaster", description: "Bing search data for your site.", status: "not_configured" },
    { id: "ga4", name: "Google Analytics 4", description: "AI referral visits to your site.", status: "not_configured" },
    { id: "linkup", name: "Linkup", description: "Web sources for briefs and enrichment.", status: "configured" },
  ],
};

export const SAMPLE_LIBRARY: StudioLibrary = {
  sample: true,
  items: [
    { id: "lib_sample0000000001", kind: "doc", name: "[SAMPLE] Competitor brief", origin: "playground", updatedAt: "2026-11-17T08:00:00.000Z" },
    { id: "lib_sample0000000002", kind: "sheet", name: "[SAMPLE] Signals export", origin: "upload", updatedAt: "2026-11-16T08:00:00.000Z" },
    { id: "lib_sample0000000003", kind: "board", name: "[SAMPLE] Share of voice", origin: "pinned", updatedAt: "2026-11-16T09:00:00.000Z" },
  ],
};
