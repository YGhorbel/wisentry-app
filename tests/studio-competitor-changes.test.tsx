import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { askStudio } from "@/components/studio/ask-client";
import { PANEL_RENDERERS, ResultBody, drawable } from "@/components/studio/ResultPanel";
import { sampleSource } from "@/lib/dashboard/source/sample";
import type { DashboardSource, Sourced } from "@/lib/dashboard/source/types";
import type { CompetitorChangeRow, CompetitorChangesView } from "@/lib/dashboard/source/gtm-types";
import { ASK_PROMPTS, PanelItemSchema, visualise } from "@/lib/studio";
import { CompetitorChangesDataSchema } from "@/lib/studio/competitor-changes";
import { matchIntent } from "@/lib/studio/intents";
import { isShowable } from "@/lib/studio/showable";
import { askFetch } from "./studio-ask-fake";

afterEach(cleanup);

const base = { projectId: "p1", range: 30 as const, model: "all" as const };
const row: CompetitorChangeRow = {
  eventId: "evt_abcdefghijklmnopqrst", watchId: "pw_abcdefghijklmnopqrst", entityId: "ent_1", competitor: "Rival",
  page: "https://rival.example.com/pricing", kind: "pricing", day: "2026-11-18",
  summary: 'New text on the pricing page: "Pro is now $29 per month."', changeType: "price",
  draft: { templateKey: "pricing.price", text: "Rival changed its prices. Review before you use it.", status: "draft" },
  sourceUrl: "https://rival.example.com/pricing", evidenceIds: ["ev_abcdefghijklmnopqrst"],
};
const liveSource = (r: Sourced<CompetitorChangesView>, onMentions = vi.fn()): DashboardSource => ({
  ...sampleSource,
  mentions: async (q) => { onMentions(); return sampleSource.mentions(q); },
  competitorChanges: async () => r,
});
const okLive = (changes: CompetitorChangeRow[], days = 30): Sourced<CompetitorChangesView> =>
  ({ status: "ok", mode: "live", isSample: false, asOf: "2026-11-19T12:00:00.000Z", data: { days, changes } });

describe("What did competitors change? (#177 item 3)", () => {
  it("is showable, and its fixed question and close wordings match the competitor changes widget", () => {
    expect(isShowable("competitor-changes")).toBe(true);
    expect(ASK_PROMPTS["competitor-changes"]).toBe("What did competitors change?");
    for (const q of ["What did competitors change?", "what have competitors changed", "competitor pages", "a competitor moved", "competitor changes this week"]) {
      expect(matchIntent(q)?.widgetId, q).toBe("competitor-changes");
    }
    expect(matchIntent("what changed this week")?.widgetId).toBe("cross");
  });

  it("returns a list item, not a chart: page, kind, when, summary, one draft and a source link per change", async () => {
    const mentions = vi.fn();
    const r = await visualise(liveSource(okLive([row]), mentions), { ...base, widgetId: "competitor-changes" });
    if (r.status !== "ok") throw new Error("expected ok");
    const item = PanelItemSchema.parse(r.item);
    expect(item).toMatchObject({ id: "pnl_competitor-changes_30_all", widgetId: "competitor-changes", title: "What competitors changed, 30 days", sample: false, refreshedAt: "2026-11-19T12:00:00.000Z" });
    expect(item.source).toEqual({ kind: "page_watch", label: "Competitor page watch" });
    const d = CompetitorChangesDataSchema.parse(item.data);
    expect(d.items).toEqual([{
      id: row.eventId, competitor: "Rival", page: row.page, kind: "pricing", when: "2026-11-18", summary: row.summary,
      draft: { text: row.draft.text, status: "draft" }, sourceUrl: row.sourceUrl,
    }]);
    expect(mentions).not.toHaveBeenCalled();
  });

  it("labels the sample answer SAMPLE, and passes empty and error states through without inventing rows", async () => {
    const s = await visualise(sampleSource, { ...base, widgetId: "competitor-changes" });
    if (s.status !== "ok") throw new Error("expected ok");
    expect(s.item.title).toBe("[SAMPLE] What competitors changed, 30 days");
    expect(s.item.source).toEqual({ kind: "sample", label: "[SAMPLE] example competitor pages" });
    expect(s.item.sample).toBe(true);
    expect(await visualise(liveSource({ status: "empty", mode: "live", reason: "no_data" }), { ...base, widgetId: "competitor-changes" })).toEqual({ status: "empty", reason: "no_data" });
    expect(await visualise(liveSource({ status: "error", mode: "live", code: "unavailable" }), { ...base, widgetId: "competitor-changes" })).toEqual({ status: "error", code: "unavailable" });
    const throwing = { ...sampleSource, competitorChanges: async () => { throw new Error("down"); } } as DashboardSource;
    expect(await visualise(throwing, { ...base, widgetId: "competitor-changes" })).toEqual({ status: "error", code: "unavailable" });
  });

  it("refuses a row whose reply is not a draft or whose link is not a web link", async () => {
    const sent = { ...row, draft: { ...row.draft, status: "sent" } } as unknown as CompetitorChangeRow;
    expect(await visualise(liveSource(okLive([sent])), { ...base, widgetId: "competitor-changes" })).toEqual({ status: "error", code: "bad_data" });
    const js = { ...row, sourceUrl: "javascript:alert(1)" };
    expect(await visualise(liveSource(okLive([js])), { ...base, widgetId: "competitor-changes" })).toEqual({ status: "error", code: "bad_data" });
  });

  it("shows the days the route read: the 90-day range reads the 30-day review", async () => {
    const r = await visualise(liveSource(okLive([row], 30)), { ...base, range: 90, widgetId: "competitor-changes" });
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.item.title).toBe("What competitors changed, 30 days");
    expect(CompetitorChangesDataSchema.parse(r.item.data)).toMatchObject({ range: 90, days: 30 });
  });

  it("draws a list with each change, its draft labelled not sent, and a safe source link", async () => {
    const r = await visualise(liveSource(okLive([row, { ...row, eventId: "evt_b", kind: "homepage", page: "https://rival.example.com/", sourceUrl: "https://rival.example.com/" }])), { ...base, widgetId: "competitor-changes" });
    if (r.status !== "ok") throw new Error("expected ok");
    render(<ResultBody item={r.item} />);
    const list = screen.getByRole("list", { name: "Competitor changes" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    const first = within(items[0]!);
    expect(first.getByText("Rival")).toBeTruthy();
    expect(first.getByText("Pricing page")).toBeTruthy();
    expect(first.getByText("2026-11-18").tagName).toBe("TIME");
    expect(first.getByText(row.summary)).toBeTruthy();
    expect(first.getByText("Draft reply, not sent")).toBeTruthy();
    expect(first.getByText(row.draft.text)).toBeTruthy();
    const link = first.getByRole("link");
    expect(link.getAttribute("href")).toBe(row.sourceUrl);
    expect(link.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(within(items[1]!).getByText("Homepage")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("button", { name: /send|post|email/i })).toBeNull();
  });

  it("goes through the real ask handler to a drawable part", async () => {
    const out = await askStudio({ text: "What did competitors change?" }, askFetch() as unknown as typeof fetch);
    if (out.kind !== "part") throw new Error("expected a part");
    const item = drawable(out.asked);
    expect(item?.widgetId).toBe("competitor-changes");
    expect(PANEL_RENDERERS["competitor-changes"]!.draw(item!.data)).not.toBeNull();
  });
});
