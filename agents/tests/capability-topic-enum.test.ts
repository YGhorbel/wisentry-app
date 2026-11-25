// Q3b (#265, arch F2): the gap topic of a capability request is a closed enum, in zod and in SQL (0052), so a bucket key can never
// carry idea text. The browser's list (src/lib/studio/chat-answer.ts) is read as text, so this package needs nothing from the root.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MISS_GROUPS, MISS_REASONS } from "../src/capability/schema";
import { ChatAskSchema, GAP_TOPICS, GapTopic } from "../src/chat/context";
import { ClaimType } from "../src/ledger/schema";
import { CAPABILITY_DETAIL_KEYS, GatePayload } from "../src/inbox/schema";
import { memoryInboxStore } from "../src/inbox/store";

const CANARY = "vegan-dog-treats";
const ASK = { topicId: "revenue", gapType: "not_known_yet", widgetGroup: "none", closestWidgetId: "none", reason: "no_match" } as const;
const detail = (over: Record<string, string> = {}) => ({ topic_id: "revenue", gap_type: "not_known_yet", widget_group: "none", closest_widget_id: "none", reason: "no_match", ...over });
const request = (d: Record<string, string>) => ({ gate: "capability_request" as const, detail: d, resume: { kind: "none" as const, actions: ["dismiss" as const] } });

describe("GapTopic is a closed enum", () => {
  it("is the claim types plus why, revenue, traffic and other", () => {
    expect([...GAP_TOPICS]).toEqual([...ClaimType.options, "why", "revenue", "traffic", "other"]);
  });
  it("refuses a free slug that the old stand-in regex let through", () => {
    for (const t of [CANARY, "pricing", "churn", "Revenue", "", "x".repeat(41)]) expect(GapTopic.safeParse(t).success, t).toBe(false);
    for (const t of GAP_TOPICS) expect(GapTopic.safeParse(t).success, t).toBe(true);
  });
  it("the chat ask accepts only an enum topic", () => {
    expect(ChatAskSchema.safeParse(ASK).success).toBe(true);
    expect(ChatAskSchema.safeParse({ ...ASK, topicId: CANARY }).success).toBe(false);
  });
});

describe("a capability_request detail is closed: five ids or enums, nothing else", () => {
  it("accepts every enum topic", () => {
    for (const t of GAP_TOPICS) expect(GatePayload.safeParse(request(detail({ topic_id: t }))).success, t).toBe(true);
  });
  it("refuses a free topic, another gap type, an unknown group or reason, a missing key or an extra key", () => {
    const { reason: _r, ...missing } = detail();
    for (const d of [detail({ topic_id: CANARY }), detail({ gap_type: "other" }), detail({ widget_group: "nope" }), detail({ reason: "because" }), detail({ closest_widget_id: "Has Space" }), missing, { ...detail(), note: CANARY }])
      expect(GatePayload.safeParse(request(d)).success, JSON.stringify(d)).toBe(false);
  });
  it("leaves other gates' detail as it was", () => {
    expect(GatePayload.safeParse({ gate: "alert", detail: { topic_id: CANARY }, resume: { kind: "none", actions: ["acknowledge"] } }).success).toBe(true);
  });
  it("the memory store refuses to open a request with a free topic", async () => {
    const s = memoryInboxStore();
    await expect(s.open({ projectId: "p", runKind: "chat_capability", runId: "r1", now: new Date(), ...request(detail({ topic_id: CANARY })) })).rejects.toThrow();
    expect(await s.list("p")).toEqual([]);
  });
});

const sql = readFileSync(new URL("../migrations/0052_inbox_capability_detail.sql", import.meta.url), "utf8");
const listIn = (col: string) => {
  const m = sql.match(new RegExp(`detail->>'${col}' IN \\(([^)]*)\\)`));
  return m ? m[1]!.split(",").map((s) => s.trim().replace(/^'|'$/g, "")) : null;
};
describe("migration 0052_inbox_capability_detail", () => {
  it("lists exactly the zod enums", () => {
    expect(listIn("topic_id")).toEqual([...GAP_TOPICS]);
    expect(listIn("widget_group")).toEqual([...MISS_GROUPS]);
    expect(listIn("reason")).toEqual([...MISS_REASONS]);
    expect(sql).toMatch(/detail->>'gap_type' = 'not_known_yet'/);
    expect(sql).toMatch(/detail->>'closest_widget_id' ~ '\^\[a-z0-9-\]\{1,40\}\$'/);
  });
  it("allows no key beyond the five", () => {
    const m = sql.match(/detail - ARRAY\[([^\]]*)\] = '\{\}'::jsonb/);
    expect(m?.[1]!.split(",").map((s) => s.trim().replace(/^'|'$/g, "")).sort()).toEqual([...CAPABILITY_DETAIL_KEYS].sort());
  });
  it("applies only to capability_request, is idempotent, and adds the CHECK NOT VALID before it validates it", () => {
    expect(sql).toMatch(/CHECK \(gate <> 'capability_request' OR \(/);
    expect(sql).toMatch(/DROP CONSTRAINT IF EXISTS inbox_items_capability_detail_check;/);
    expect(sql).toMatch(/\) NOT VALID;/);
    expect(sql.indexOf("NOT VALID")).toBeLessThan(sql.indexOf("VALIDATE CONSTRAINT inbox_items_capability_detail_check"));
  });
  it("maps a pre-0052 topic outside the enum to 'other', with the same list, before it adds the CHECK", () => {
    const m = sql.match(/WHEN detail->>'topic_id' = ANY \(ARRAY\[([^\]]*)\]\) THEN detail->>'topic_id' ELSE 'other' END/);
    expect(m?.[1]!.split(",").map((s) => s.trim().replace(/^'|'$/g, ""))).toEqual([...GAP_TOPICS]);
    expect(sql).toMatch(/UPDATE app\.inbox_items SET detail = /);
    expect(sql.indexOf("UPDATE app.inbox_items")).toBeLessThan(sql.indexOf("ADD CONSTRAINT inbox_items_capability_detail_check"));
  });
});

describe("drift against the browser's GAP_TOPICS", () => {
  const web = readFileSync(new URL("../../src/lib/studio/chat-answer.ts", import.meta.url), "utf8");
  it("src/lib/studio/chat-answer.ts lists the same topics", () => {
    const claim = web.match(/export const CLAIM_TYPES = \[([^\]]*)\] as const;/)![1]!.split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
    const rest = web.match(/export const GAP_TOPICS = \[\.\.\.CLAIM_TYPES, ([^\]]*)\] as const;/)![1]!.split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
    expect([...claim, ...rest]).toEqual([...GAP_TOPICS]);
  });
});
