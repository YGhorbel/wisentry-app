import { describe, expect, it } from "vitest";
import type { MonitorAlert } from "@/lib/dashboard/monitor";
import {
  SAMPLE_MONITOR_AS_OF,
  WATCH_STATUS,
  competitorChanges,
  sampleMonitorAlerts,
  watchPath,
  weeklyDigest,
} from "@/lib/dashboard/monitor-view";

const alert = (over: Partial<MonitorAlert>): MonitorAlert => ({
  id: "a1",
  rule: "theme_growing",
  subjectKind: "theme",
  subjectId: "mth_1",
  day: "2026-11-17",
  before: {},
  after: {},
  evidenceIds: [],
  status: "routed",
  createdAt: "2026-11-17T08:00:00.000Z",
  ...over,
});

describe("weeklyDigest", () => {
  it("counts alerts in the 7 days up to the reference day and skips suppressed ones", () => {
    const alerts = [
      alert({ id: "in1", day: "2026-11-17" }),
      alert({ id: "in2", day: "2026-11-11" }),
      alert({ id: "old", day: "2026-11-10" }),
      alert({ id: "sup", day: "2026-11-16", status: "suppressed", reason: "cooldown" }),
      alert({ id: "future", day: "2026-11-18" }),
    ];
    const d = weeklyDigest(alerts, "2026-11-17");
    expect(d.count).toBe(2);
    expect(d.lines.map((l) => l.id)).toEqual(["in1", "in2"]);
  });

  it("uses the plain rule wording and the evidence count, never invented text", () => {
    const d = weeklyDigest(
      [alert({ rule: "visibility_drop", evidenceIds: [], before: { visibility: 42 }, after: { visibility: 38 } })],
      "2026-11-17",
    );
    expect(d.lines[0].text).toContain("AI answers mention you less");
    expect(d.lines[0].detail).toBe("visibility 42 to 38");
    expect(d.lines[0].evidenceCount).toBe(0);
  });

  it("names the theme numbers in plain words, not their storage keys (B9)", () => {
    const d = weeklyDigest(
      [
        alert({ id: "g", before: { items7: 8, prev7: 3 }, after: { items7: 20, prev7: 3 } }),
        alert({ id: "s", rule: "theme_recurring", before: { topShare: 0.42, days: 2 }, after: { topShare: 0.6, days: 5 } }),
        alert({ id: "u", before: { new_metric: 1 }, after: { new_metric: 2 } }),
      ],
      "2026-11-17",
    );
    const detail = Object.fromEntries(d.lines.map((l) => [l.id, l.detail]));
    expect(detail.g).toBe("mentions in the last 7 days 8 to 20");
    expect(detail.s).toBe("top source share 42% to 60%, days with mentions 2 to 5");
    expect(detail.u).toBe("new metric 1 to 2");
    const sample = sampleMonitorAlerts();
    const lines = sample.status === "ok" ? weeklyDigest(sample.data.alerts, SAMPLE_MONITOR_AS_OF).lines : [];
    expect(lines.map((l) => l.detail).join(" ")).not.toMatch(/items7|prev7|items14|topShare/);
  });

  it("is empty with no alerts in the window", () => {
    expect(weeklyDigest([], "2026-11-17")).toEqual({ count: 0, lines: [] });
  });
});

describe("competitorChanges", () => {
  it("keeps only competitor_event alerts, newest first, at most the limit", () => {
    const alerts = [
      alert({ id: "e1", rule: "competitor_event", day: "2026-11-10" }),
      alert({ id: "x", rule: "theme_growing", day: "2026-11-17" }),
      alert({ id: "e2", rule: "competitor_event", day: "2026-11-16" }),
      alert({ id: "e3", rule: "competitor_event", day: "2026-11-12", status: "suppressed" }),
    ];
    expect(competitorChanges(alerts, 5).map((c) => c.id)).toEqual(["e2", "e1"]);
    expect(competitorChanges(alerts, 1).map((c) => c.id)).toEqual(["e2"]);
  });

  it("reads the entity and watch ids from the alert", () => {
    const [c] = competitorChanges(
      [alert({ rule: "competitor_event", after: { entityId: "ent_1", watchId: "pw_1" } })],
      5,
    );
    expect(c.entityId).toBe("ent_1");
    expect(c.watchId).toBe("pw_1");
  });
});

describe("watch helpers", () => {
  it("shows host and path only", () => {
    expect(watchPath("https://rival.example.com/pricing?x=1")).toBe("rival.example.com/pricing");
    expect(watchPath("not a url")).toBe("not a url");
  });
  it("has plain wording for every status", () => {
    expect(WATCH_STATUS.active.label).toBe("Watching");
    expect(WATCH_STATUS.js_shell.label).toBe("Needs JavaScript");
    expect(WATCH_STATUS.fetch_failed.label).toBe("Check failed");
    expect(WATCH_STATUS.unknown.label).toBe("Unknown");
  });
});

describe("sample monitor data", () => {
  it("is labelled sample and yields five changes this week", () => {
    const s = sampleMonitorAlerts();
    expect(s.status).toBe("ok");
    if (s.status === "ok") {
      expect(s.isSample).toBe(true);
      expect(weeklyDigest(s.data.alerts, SAMPLE_MONITOR_AS_OF).count).toBe(5);
    }
  });
});
