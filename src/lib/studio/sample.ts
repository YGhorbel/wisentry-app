/** Labelled SAMPLE data for the Studio contract. Every title or text carries "[SAMPLE]"; nothing here is a claim about a real project. */
import type { PanelItem, StudioLibrary, StudioPlaygrounds, StudioPlugins, StudioSchedules, PlaygroundView } from "./types";

/** Empty-playground starter chips (4 max, issue #129). Sample prompts, not claims. */
export const STARTER_PROMPTS = ["Compare my top 3 competitors", "Chart my share of voice", "What changed this week", "Draft a doc from this"] as const;

const panelItem: PanelItem = {
  id: "pnl_sample0000000001", widgetId: "share", title: "[SAMPLE] Share of voice, 30 days",
  data: { series: [{ name: "[SAMPLE] You", value: 18 }, { name: "[SAMPLE] Competitor A", value: 31 }, { name: "[SAMPLE] Competitor B", value: 22 }] },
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
