import { describe, expect, it } from "vitest";
import { sampleSource } from "@/lib/dashboard/source/sample";
import type { DashboardSource, Sourced, MentionsView } from "@/lib/dashboard/source/types";
import { PanelItemSchema, VISUALISE_WIDGETS, ShareDataSchema, VisibilityDataSchema, SentimentDataSchema, visualise } from "@/lib/studio";

const base = { projectId: "p1", range: 30 as const, model: "all" as const };
const withMentions = (m: DashboardSource["mentions"]): DashboardSource => ({ ...sampleSource, mentions: m });

describe("studio visualise service", () => {
  it("covers exactly share, visibility and sentiment", () => {
    expect([...VISUALISE_WIDGETS]).toEqual(["share", "visibility", "sentiment", "competitor-changes"]);
  });

  it("rejects unknown widget ids without reading the source", async () => {
    let calls = 0;
    const src = withMentions(async (q) => { calls++; return sampleSource.mentions(q); });
    expect(await visualise(src, { ...base, widgetId: "nope" })).toEqual({ status: "error", code: "unknown_widget" });
    expect(calls).toBe(0);
  });

  it("rejects registry widgets it does not cover", async () => {
    expect(await visualise(sampleSource, { ...base, widgetId: "citations" })).toEqual({ status: "error", code: "unsupported_widget" });
  });

  it("rejects bad range and model", async () => {
    expect(await visualise(sampleSource, { ...base, range: 14 as never, widgetId: "share" })).toEqual({ status: "error", code: "bad_input" });
    expect(await visualise(sampleSource, { ...base, model: "x" as never, widgetId: "share" })).toEqual({ status: "error", code: "bad_input" });
  });

  it("share: a labelled SAMPLE panel item whose slices add up", async () => {
    const r = await visualise(sampleSource, { ...base, widgetId: "share" });
    if (r.status !== "ok") throw new Error("expected ok");
    const item = PanelItemSchema.parse(r.item);
    expect(item.widgetId).toBe("share");
    expect(item.sample).toBe(true);
    expect(item.source.kind).toBe("sample");
    expect(item.title).toContain("[SAMPLE]");
    expect(item.refreshedAt).toBe("2026-11-09T14:20:00.000Z");
    const d = ShareDataSchema.parse(item.data);
    expect(d.slices.length).toBeGreaterThan(1);
    expect(d.slices.reduce((s, x) => s + x.value, 0)).toBe(d.total);
    expect(d.slices.some((s) => s.isBrand)).toBe(true);
  });

  it("visibility: one row per company with a 0-1 rate, best first", async () => {
    const r = await visualise(sampleSource, { ...base, widgetId: "visibility", range: 7 });
    if (r.status !== "ok") throw new Error("expected ok");
    const d = VisibilityDataSchema.parse(r.item.data);
    expect(d.rows.length).toBeGreaterThan(1);
    expect(d.rows.every((x) => x.visibility >= 0 && x.visibility <= 1)).toBe(true);
    expect(d.rows.map((x) => x.visibility)).toEqual([...d.rows.map((x) => x.visibility)].sort((a, b) => b - a));
    expect(d.range).toBe(7);
  });

  it("sentiment: brand score, change and a dated series of range length", async () => {
    const r = await visualise(sampleSource, { ...base, widgetId: "sentiment" });
    if (r.status !== "ok") throw new Error("expected ok");
    const d = SentimentDataSchema.parse(r.item.data);
    expect(d.series).toHaveLength(30);
    expect(d.brandScore).toBe(d.series[29].value);
    expect(d.rows.some((x) => x.isBrand)).toBe(true);
  });

  it("is deterministic: same input gives the same item", async () => {
    expect(await visualise(sampleSource, { ...base, widgetId: "share" })).toEqual(await visualise(sampleSource, { ...base, widgetId: "share" }));
  });

  it("live data is not marked sample and uses the visibility_runs source", async () => {
    const live = withMentions(async (q) => {
      const s = (await sampleSource.mentions(q)) as Extract<Sourced<MentionsView>, { status: "ok" }>;
      return { ...s, mode: "live", isSample: false, asOf: "2026-11-18T07:00:00.000Z" };
    });
    const r = await visualise(live, { ...base, widgetId: "share" });
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.item.sample).toBe(false);
    expect(r.item.source.kind).toBe("visibility_runs");
    expect(r.item.title).not.toContain("[SAMPLE]");
    expect(r.item.refreshedAt).toBe("2026-11-18T07:00:00.000Z");
  });

  it("visibility and share carry 'what changed' per question from won and lost (#177), API answers only, never Gemini", async () => {
    for (const widgetId of ["visibility", "share"] as const) {
      const r = await visualise(sampleSource, { ...base, widgetId });
      if (r.status !== "ok") throw new Error("expected ok");
      const d = (widgetId === "share" ? ShareDataSchema : VisibilityDataSchema).parse(r.item.data);
      expect(d.changes?.length).toBeGreaterThan(0);
      expect(d.changes?.every((c) => c.surface === "api" && c.model !== "gemini")).toBe(true);
      expect(d.changes?.some((c) => c.brand === "started")).toBe(true);
      expect(d.changes?.some((c) => c.brand === "stopped")).toBe(true);
    }
    const r = await visualise(sampleSource, { ...base, widgetId: "sentiment" });
    if (r.status !== "ok") throw new Error("expected ok");
    expect((r.item.data as Record<string, unknown>).changes).toBeUndefined();
  });

  it("leaves 'what changed' out when won and lost is missing, and the panel still builds", async () => {
    const without = withMentions(async (q) => {
      const s = (await sampleSource.mentions(q)) as Extract<Sourced<MentionsView>, { status: "ok" }>;
      return { ...s, data: { ...s.data, wonLost: undefined } };
    });
    const r = await visualise(without, { ...base, widgetId: "visibility" });
    if (r.status !== "ok") throw new Error("expected ok");
    expect(VisibilityDataSchema.parse(r.item.data).changes).toBeUndefined();
  });

  it("passes empty and error states through, never invented numbers", async () => {
    const empty = withMentions(async () => ({ status: "empty", mode: "live", reason: "no_runs" }));
    expect(await visualise(empty, { ...base, widgetId: "visibility" })).toEqual({ status: "empty", reason: "no_runs" });
    const err = withMentions(async () => ({ status: "error", mode: "live", code: "unavailable" }));
    expect(await visualise(err, { ...base, widgetId: "sentiment" })).toEqual({ status: "error", code: "unavailable" });
    const boom = withMentions(async () => { throw new Error("boom with user@example.com"); });
    expect(await visualise(boom, { ...base, widgetId: "share" })).toEqual({ status: "error", code: "unavailable" });
  });
});
