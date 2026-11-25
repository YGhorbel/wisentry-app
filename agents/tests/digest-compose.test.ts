import { describe, expect, it } from "vitest";
import { composeDigest, PROMO_WORDS } from "../src/digest/compose";
import type { InboxItem } from "../src/inbox/schema";
import type { AlertRow } from "../src/monitor/run-store";

const now = new Date("2026-11-24T09:00:00Z");
const IDEA = "a vegan dog food subscription for busy parents";
const TYPED = "someone@example.com";

const item = (over: Partial<InboxItem> = {}): InboxItem => ({
  id: "inb_aaaaaaaaaaaaaaaaaaaa", projectId: "proj-u", gate: "quote", detail: { quoteUsd: 3, note: IDEA, contact: TYPED }, resume: { kind: "none", actions: ["approve", "decline"] },
  status: "open", runKind: "insight", runId: "run_1", createdAt: new Date("2026-11-23T10:00:00Z"), expiresAt: new Date("2026-11-30T10:00:00Z"), ...over,
});
const alert = (over: Partial<AlertRow> = {}): AlertRow => ({
  id: "alr_aaaaaaaaaaaaaaaaaaaa", projectId: "proj-u", runId: "mrun_1", rule: "theme_growing", subjectKind: "theme", subjectId: IDEA, day: "2026-11-23",
  before: { n: 2 }, after: { n: 5, label: IDEA }, evidenceIds: ["ev_1"], status: "routed", createdAt: new Date("2026-11-23T08:00:00Z"), ...over,
});

describe("composeDigest", () => {
  it("returns null when there is nothing to report, so an empty digest is never sent", () => {
    expect(composeDigest({ inbox: [], alerts: [], now })).toBeNull();
    // decided items, alert-gate items (the alert itself is listed), unrouted alerts and old alerts do not count
    expect(composeDigest({
      inbox: [item({ status: "approved" }), item({ gate: "alert", runKind: "monitor_alert" })],
      alerts: [alert({ status: "counted" }), alert({ status: "suppressed" }), alert({ createdAt: new Date("2026-11-10T00:00:00Z") })],
      now,
    })).toBeNull();
  });

  it("counts open inbox items and routed alerts from the last 7 days", () => {
    const d = composeDigest({ inbox: [item(), item({ gate: "monthly_cap" })], alerts: [alert(), alert({ rule: "visibility_drop" })], now })!;
    expect(d.counts).toEqual({ waiting: 2, alerts: 2 });
    expect(d.subject).toBe("Your Wisentry digest: 2 waiting, 2 alerts");
    expect(d.text).toContain("Waiting for your answer (2)");
    expect(d.text).toContain("New alerts (2)");
  });

  it("never copies ids, theme labels, detail text or typed emails into the mail", () => {
    const d = composeDigest({ inbox: [item()], alerts: [alert()], now })!;
    const all = `${d.subject}\n${d.text}`;
    for (const leak of [IDEA, TYPED, "inb_", "alr_", "ev_1", "run_1", "proj-u", "@"]) expect(all).not.toContain(leak);
  });

  it("has no promo content and no prices", () => {
    const d = composeDigest({
      inbox: [item(), item({ gate: "day_cap" }), item({ gate: "brief_change" })],
      alerts: [alert(), alert({ rule: "competitor_entered" }), alert({ rule: "competitor_event" }), alert({ rule: "theme_recurring" })],
      now,
    })!;
    const all = `${d.subject}\n${d.text}`.toLowerCase();
    for (const w of PROMO_WORDS) expect(all).not.toContain(w);
    expect(all).not.toContain("$");
  });

  describe("requests to the team (Q3, #265)", () => {
    const req = (over: Partial<InboxItem> = {}) => item({
      gate: "capability_request", runKind: "chat_capability",
      detail: { topic_id: "revenue", gap_type: "not_known_yet", widget_group: "none", closest_widget_id: "none", reason: "no_match" },
      resume: { kind: "none", actions: ["dismiss"] }, ...over,
    });

    it("lists an open request under its own section, never under Waiting for your answer", () => {
      const d = composeDigest({ inbox: [item(), req()], alerts: [], now })!;
      const [waiting, requests] = d.text.split("Your requests to the team");
      expect(requests).toContain("Your request to the team is open (since 2026-11-23)");
      expect(waiting).toContain("Waiting for your answer (1)");
      expect(waiting).not.toContain("request");
      expect(d.text).toContain("Your requests to the team (1)");
      expect(d.counts).toEqual({ waiting: 1, alerts: 0 });
    });

    it("says the team has seen a request, from the outcome enum only", () => {
      const d = composeDigest({ inbox: [item(), req({ outcome: "seen", outcomeAt: now })], alerts: [], now })!;
      expect(d.text).toContain("The team has seen your request (since 2026-11-23)");
      expect(d.text).not.toContain("is open");
    });

    it("an open request alone sends no digest: the founder owes no answer", () => {
      expect(composeDigest({ inbox: [req()], alerts: [], now })).toBeNull();
    });

    it("a closed request is not listed, and nothing from its detail reaches the mail", () => {
      const d = composeDigest({ inbox: [req({ status: "declined" }), req({ status: "approved", outcome: "added" }), req()], alerts: [alert()], now })!;
      expect(d.text).toContain("Your requests to the team (1)");
      for (const leak of ["pricing", "not_known_yet", "no_match", "chat_capability", "inb_"]) expect(d.text).not.toContain(leak);
    });
  });

  it("caps the rows per section and says how many more", () => {
    const many = Array.from({ length: 12 }, (_, i) => alert({ id: `alr_${String(i).padStart(20, "0")}` }));
    const d = composeDigest({ inbox: [], alerts: many, now })!;
    expect(d.counts.alerts).toBe(12);
    expect(d.text.split("\n").filter((l) => l.startsWith("- ")).length).toBe(5);
    expect(d.text).toContain("and 7 more");
  });
});
