import { describe, expect, it } from "vitest";
import { WIDGET_IDS } from "@/lib/dashboard/widget-registry";
import {
  PanelItemSchema, PlaygroundViewSchema, SAMPLE_LIBRARY, SAMPLE_PLAYGROUND, SAMPLE_PLAYGROUNDS, SAMPLE_PLUGINS, SAMPLE_SCHEDULES, SCHEDULE_JOBS, PLUGIN_IDS,
  STARTER_PROMPTS,
} from "@/lib/studio";

describe("studio contract", () => {
  it("labels every sample object as sample", () => {
    for (const s of [SAMPLE_PLAYGROUND, SAMPLE_PLAYGROUNDS, SAMPLE_SCHEDULES, SAMPLE_PLUGINS, SAMPLE_LIBRARY]) expect(s.sample).toBe(true);
    expect(SAMPLE_PLAYGROUND.panelItems.every((p) => p.sample)).toBe(true);
    expect(SAMPLE_PLAYGROUND.title).toContain("[SAMPLE]");
  });
  it("sample playground parses and its cards point at real panel items and registry widgets", () => {
    const { sample, ...view } = SAMPLE_PLAYGROUND;
    expect(sample).toBe(true);
    expect(PlaygroundViewSchema.parse(view)).toEqual(view);
    const items = new Map(view.panelItems.map((p) => [p.id, p]));
    const cards = view.messages.flatMap((m) => m.resultCards);
    expect(cards.length).toBeGreaterThan(0);
    for (const c of cards) {
      expect(items.get(c.panelItemId)?.widgetId).toBe(c.widgetId);
      expect(WIDGET_IDS).toContain(c.widgetId);
    }
  });
  it("rejects a panel item with an unknown widget id, a missing source or a bad date", () => {
    const ok = SAMPLE_PLAYGROUND.panelItems[0];
    expect(PanelItemSchema.safeParse(ok).success).toBe(true);
    expect(PanelItemSchema.safeParse({ ...ok, widgetId: "not-a-widget" }).success).toBe(false);
    expect(PanelItemSchema.safeParse({ ...ok, source: undefined }).success).toBe(false);
    expect(PanelItemSchema.safeParse({ ...ok, refreshedAt: "yesterday" }).success).toBe(false);
  });
  it("schedules cover the seven system jobs once each, none user-defined", () => {
    expect(SCHEDULE_JOBS).toEqual(["listener", "visibility", "page_watch", "monitor", "seo_crawl", "gsc_pull", "bing_pull"]);
    expect(SAMPLE_SCHEDULES.rows.map((r) => r.job).sort()).toEqual([...SCHEDULE_JOBS].sort());
    for (const r of SAMPLE_SCHEDULES.rows) expect(r.kind).toBe("system");
  });
  it("plugins list the four existing integrations and carry no secret field", () => {
    expect(SAMPLE_PLUGINS.rows.map((r) => r.id).sort()).toEqual([...PLUGIN_IDS].sort());
    expect(PLUGIN_IDS).toEqual(["gsc", "bing", "ga4", "linkup"]);
    for (const r of SAMPLE_PLUGINS.rows) expect(Object.keys(r).join()).not.toMatch(/key|token|secret|path|credential/i);
  });
  it("library lists docs, sheets and a board item; starters are at most 4", () => {
    expect(new Set(SAMPLE_LIBRARY.items.map((i) => i.kind))).toEqual(new Set(["doc", "sheet", "board"]));
    expect(STARTER_PROMPTS.length).toBeLessThanOrEqual(4);
    expect(SAMPLE_PLAYGROUNDS.rows.length).toBeGreaterThan(0);
  });
  it("sample text holds no email address", () => {
    expect(JSON.stringify([SAMPLE_PLAYGROUND, SAMPLE_LIBRARY, SAMPLE_PLUGINS])).not.toMatch(/@\w+\.\w+/);
  });
});
