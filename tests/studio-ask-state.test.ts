import { describe, expect, it } from "vitest";
import type { InboxItem } from "@/lib/dashboard/inbox";
import { askStateOf, requestResultOf, REQUEST_COPY, ASK_STATE_COPY } from "@/lib/studio/ask-state";
import { InboxItemSchema } from "@/lib/studio/inbox";

/** Q3 (#265): ids and enums only. No fixture here holds anything a founder typed. */
const ID = (n: number) => `inb_${String(n).padStart(20, "0")}`;
const req = (over: Partial<InboxItem> = {}, detail: Partial<Record<string, string>> = {}): InboxItem => ({
  id: ID(1), gate: "capability_request", actions: ["dismiss"], status: "open", runKind: "chat_capability", runId: "chat_run_1",
  detail: { topic_id: "revenue", gap_type: "not_known_yet", widget_group: "none", closest_widget_id: "none", reason: "no_match", ...detail },
  createdAt: "2026-11-20T10:00:00.000Z", expiresAt: "2026-11-27T10:00:00.000Z", ...over,
});

describe("askStateOf (Q3, #265)", () => {
  it("is idle with no matching request", () => {
    expect(askStateOf([], "revenue", "not_known_yet")).toBe("idle");
  });

  it("ignores requests for other topics, other gap types and other gates", () => {
    const items = [
      req({}, { topic_id: "traffic" }),
      req({}, { gap_type: "other_kind" }),
      { ...req(), gate: "quote" as const },
    ];
    expect(askStateOf(items, "revenue", "not_known_yet")).toBe("idle");
  });

  it("maps each item state to the gap row state", () => {
    const one = (over: Partial<InboxItem>) => askStateOf([req(over)], "revenue", "not_known_yet");
    expect(one({})).toBe("asked");
    expect(one({ outcome: "seen" })).toBe("seen");
    expect(one({ status: "cancelled", outcome: "not_planned" })).toBe("not_planned");
    expect(one({ status: "approved", outcome: "added" })).toBe("added");
    // withdrawn, closed without an outcome, or expired before Q3: the button comes back
    expect(one({ status: "declined" })).toBe("idle");
    expect(one({ status: "cancelled" })).toBe("idle");
    expect(one({ status: "expired" })).toBe("idle");
  });

  it("reads the newest match by createdAt, in any list order", () => {
    const old = req({ id: ID(1), status: "cancelled", outcome: "not_planned", createdAt: "2026-11-01T00:00:00.000Z" });
    const fresh = req({ id: ID(2), createdAt: "2026-11-22T00:00:00.000Z" });
    expect(askStateOf([fresh, old], "revenue", "not_known_yet")).toBe("asked");
    expect(askStateOf([old, fresh], "revenue", "not_known_yet")).toBe("asked");
    const withdrawn = req({ id: ID(3), status: "declined", createdAt: "2026-11-23T00:00:00.000Z" });
    expect(askStateOf([old, fresh, withdrawn], "revenue", "not_known_yet")).toBe("idle");
  });
});

describe("requestResultOf (Q3, #265)", () => {
  it("reads the four tool outputs and fails closed on anything else", () => {
    expect(requestResultOf({ status: "created", itemId: ID(1) })).toBe("created");
    expect(requestResultOf({ status: "already_open", itemId: ID(1) })).toBe("already_open");
    expect(requestResultOf({ status: "mismatch" })).toBe("failed");
    expect(requestResultOf({ status: "no_project" })).toBe("failed");
    for (const bad of [null, undefined, "created", {}, { status: "created" }, { status: "created", itemId: "x" }, { status: "created", itemId: ID(1), note: "x" }, { status: "other" }]) {
      expect(requestResultOf(bad)).toBe("failed");
    }
  });
});

describe("inbox schema carries the outcome enum only", () => {
  it("accepts the three outcomes and refuses text", () => {
    const wire = { ...req(), createdAt: "2026-11-20T10:00:00.000Z" };
    for (const outcome of ["seen", "not_planned", "added"]) expect(InboxItemSchema.safeParse({ ...wire, outcome }).success).toBe(true);
    expect(InboxItemSchema.safeParse({ ...wire, outcome: "We will build this next week" }).success).toBe(false);
    expect(InboxItemSchema.safeParse(wire).success).toBe(true);
  });
});

describe("guard: no ask text anywhere (Q3 test 7)", () => {
  it("every fixed line is copy from this module, and no fixture holds free text", () => {
    const copies: { line?: string; link?: string }[] = [...Object.values(REQUEST_COPY), ...Object.values(ASK_STATE_COPY)];
    const lines = copies.flatMap((c) => [c.line, c.link]).filter((l): l is string => l !== undefined);
    expect(lines.length).toBe(10);
    expect(lines.every((l) => l.length > 0 && !/inb_|\{|\$/.test(l))).toBe(true);
    expect(lines.join(" ")).not.toMatch(/team sees it/i);
    // Fixture detail values are ids and enums: lowercase words with _ or -, never a sentence.
    for (const v of Object.values(req().detail)) expect(String(v)).toMatch(/^[a-z0-9_-]{1,40}$/);
  });
});
