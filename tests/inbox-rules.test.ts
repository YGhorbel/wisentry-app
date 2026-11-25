// #177 item 4: rules for the approval inbox. Pure helpers, the list schema, and the gateway's refusal of anything that answers more than one item.
import { describe, expect, it, vi } from "vitest";
import { handleInbox } from "@/server/agents/inbox";
import { InboxItemSchema, SAMPLE_INBOX, actionPlan, actionTaken, decidedLine, formatEstimate, groupInbox, planSentence, type InboxItem } from "@/lib/studio";

const base = { detail: {}, status: "open" as const, runKind: "insight_explore", runId: "r", createdAt: "2026-11-17T07:00:00.000Z", expiresAt: "2026-11-24T07:00:00.000Z" };
const QUOTE: InboxItem = { ...base, id: "inb_quote00000000000000a", gate: "quote", actions: ["approve", "decline"] };
const DAY: InboxItem = { ...base, id: "inb_day0000000000000000a", gate: "day_cap", runKind: "spend_cap", detail: { reason: "day_cap", raiseUsd: 1 }, actions: ["raise_limit", "wait"] };
const MONTH: InboxItem = { ...base, id: "inb_month00000000000000a", gate: "monthly_cap", runKind: "spend_cap", detail: { reason: "monthly_cap", raiseUsd: 5 }, actions: ["raise_limit", "wait"] };
const ALERT: InboxItem = { ...base, id: "inb_alert00000000000000a", gate: "alert", runKind: "monitor_alert", actions: ["acknowledge", "dismiss"] };
const BRIEF: InboxItem = { ...base, id: "inb_brief00000000000000a", gate: "brief_change", runKind: "brief", detail: { version: 3 }, actions: ["approve", "decline"] };
const ASK: InboxItem = {
  ...base, id: "inb_ask0000000000000000a", gate: "capability_request", runKind: "chat_capability", actions: ["dismiss"],
  detail: { topic_id: "pricing", gap_type: "not_known_yet", widget_group: "none", closest_widget_id: "none", reason: "no_match" },
};

describe("each action names what it will run (verb, target, scope)", () => {
  it("founder chat step 7: a capability request can only be dismissed, and approving it is never offered", () => {
    expect(actionPlan(ASK, "dismiss")).toEqual({ verb: "Withdraw", target: "your request to the team", scope: "nothing else changes" });
    expect(actionPlan(ASK, "approve")).toBeNull();
    expect(InboxItemSchema.safeParse(ASK).success).toBe(true);
    expect(actionTaken({ ...ASK, status: "declined" })).toBe("dismiss");
    expect(actionTaken({ ...ASK, status: "approved" })).toBeNull();
  });
  it("a quote names the run it starts, and that declining spends nothing", () => {
    expect(actionPlan(QUOTE, "approve")).toEqual({ verb: "Start", target: "the Explore insights run", scope: "one run, for this project only" });
    expect(planSentence(actionPlan(QUOTE, "approve")!)).toBe("Start the Explore insights run (one run, for this project only).");
    expect(actionPlan(QUOTE, "decline")).toEqual({ verb: "Stop", target: "the Explore insights run", scope: "nothing is spent" });
  });
  it("a run kind it does not know is named plainly, never from free text", () => {
    expect(actionPlan({ ...QUOTE, runKind: "made_up" }, "approve")!.target).toBe("this run");
  });
  it("a cap names the amount stored on the item and how long the raise lasts", () => {
    expect(actionPlan(DAY, "raise_limit")).toEqual({ verb: "Raise", target: "this project's daily limit by $1.00", scope: "today (UTC) only" });
    expect(actionPlan(DAY, "wait")).toEqual({ verb: "Keep", target: "this project's daily limit", scope: "runs start again at 00:00 UTC" });
    expect(actionPlan({ ...DAY, detail: { reason: "total_day_cap" } }, "wait")!.target).toBe("the overall daily limit");
    expect(actionPlan(MONTH, "raise_limit")).toEqual({ verb: "Raise", target: "this project's monthly limit by $5.00", scope: "this month, never above the overall limit" });
    expect(actionPlan(MONTH, "wait")!.scope).toBe("runs start again on the 1st (UTC)");
    expect(actionPlan({ ...MONTH, detail: { reason: "monthly_cap" } }, "raise_limit")!.target).toBe("this project's monthly limit by the set amount");
  });
  it("an alert and a Brief change say what they touch", () => {
    expect(planSentence(actionPlan(ALERT, "acknowledge")!)).toBe("Mark this alert as seen (nothing else changes).");
    expect(actionPlan(ALERT, "dismiss")).toEqual({ verb: "Dismiss", target: "this alert", scope: "nothing else changes" });
    expect(actionPlan(BRIEF, "approve")).toEqual({ verb: "Accept", target: "the proposed change to your Brief (version 3)", scope: "your Brief only" });
    expect(actionPlan({ ...BRIEF, detail: {} }, "approve")!.target).toBe("the proposed change to your Brief");
    expect(actionPlan(BRIEF, "decline")).toEqual({ verb: "Keep", target: "your current Brief", scope: "the change is dropped" });
  });
  it("an action a gate never offers has no plan", () => {
    expect(actionPlan(QUOTE, "raise_limit")).toBeNull();
    expect(actionPlan(ALERT, "approve")).toBeNull();
  });
});

describe("decided items keep what ran and who answered", () => {
  it("the action taken comes from the outcome and the item's own actions", () => {
    expect(actionTaken({ ...QUOTE, status: "approved" })).toBe("approve");
    expect(actionTaken({ ...DAY, status: "declined" })).toBe("wait");
    expect(actionTaken({ ...ALERT, status: "approved" })).toBe("acknowledge");
    expect(actionTaken({ ...QUOTE, status: "expired" })).toBeNull();
    expect(actionTaken(QUOTE)).toBeNull();
  });
  it("the decided line names who and the outcome", () => {
    expect(decidedLine({ ...QUOTE, status: "approved", decidedBy: "you" })).toBe("Approved by you");
    expect(decidedLine({ ...QUOTE, status: "declined", decidedBy: "someone_else" })).toBe("Declined by someone else on this project");
    expect(decidedLine({ ...QUOTE, status: "expired", decidedBy: "wisentry" })).toBe("Expired, closed by Wisentry");
    expect(decidedLine({ ...QUOTE, status: "cancelled", decidedBy: "wisentry" })).toBe("Cancelled, closed by Wisentry");
    expect(decidedLine({ ...QUOTE, status: "approved" })).toBe("Approved");
  });
});

describe("open items of the same kind are batched", () => {
  it("groups open items by gate and run kind, in first-seen order, and leaves decided items out", () => {
    const a1 = { ...ALERT, id: "inb_alert00000000000001" }, a2 = { ...ALERT, id: "inb_alert00000000000002" };
    const done = { ...QUOTE, id: "inb_done000000000000000a", status: "approved" as const };
    const g = groupInbox([a1, QUOTE, done, a2]);
    expect(g.map((x) => x.items.map((i) => i.id))).toEqual([[a1.id, a2.id], [QUOTE.id]]);
    expect(g[0]!.gate).toBe("alert");
  });
});

describe("cost is never shown as $0 when it is not known", () => {
  it("formats an estimate, and a tiny one is not rounded to $0.00", () => {
    expect(formatEstimate(0.04)).toBe("$0.04");
    expect(formatEstimate(0.004)).toBe("less than $0.01");
    expect(formatEstimate(null)).toBe("Cost not known");
    expect(formatEstimate(0)).toBe("Cost not known");
  });
  it("the item schema takes cost and who decided, and refuses anything else there", () => {
    const ok = { ...QUOTE, cost: { estimateUsd: null, dayLeftUsd: 0.75 } };
    expect(InboxItemSchema.safeParse(ok).success).toBe(true);
    expect(InboxItemSchema.safeParse({ ...QUOTE, status: "approved", decidedAt: base.createdAt, decidedBy: "you" }).success).toBe(true);
    expect(InboxItemSchema.safeParse({ ...QUOTE, decidedBy: "alice" }).success).toBe(false);
    expect(InboxItemSchema.safeParse({ ...QUOTE, cost: { estimateUsd: -1, dayLeftUsd: null } }).success).toBe(false);
    expect(InboxItemSchema.safeParse({ ...QUOTE, cost: { estimateUsd: 0.1, dayLeftUsd: null, card: "x" } }).success).toBe(false);
  });
  it("the sample quote carries a cost and stays labelled sample", () => {
    expect(SAMPLE_INBOX.sample).toBe(true);
    expect(SAMPLE_INBOX.items.find((i) => i.gate === "quote")!.cost).toBeDefined();
  });
});

const config = { baseUrl: "http://agents", token: "t".repeat(32), timeoutMs: 1000 };
const ID = "inb_abcdefghij0123456789", ID2 = "inb_abcdefghij0123456780";
const req = (method: string, body?: unknown, url = "http://localhost/api/inbox") => new Request(url, { method, headers: { origin: "http://localhost" }, body: body === undefined ? undefined : JSON.stringify(body) });
const d = (fetchFn = vi.fn(async () => Response.json({ items: [] }))) => ({ env: { DEPLOY_ENV: "development" }, config, fetchFn, limiter: { hit: () => true } as never });

describe("no approve-all at the gateway", () => {
  it("refuses a bulk path, a body naming more items, and a list of ids in the path, before calling the agents server", async () => {
    const x = d();
    expect((await handleInbox(req("POST", { action: "approve" }), ["decide"], x)).status).toBe(404);
    expect((await handleInbox(req("POST", { action: "approve", ids: [ID, ID2] }), [ID, "decide"], x)).status).toBe(400);
    expect((await handleInbox(req("POST", [{ action: "approve" }, { action: "approve" }]), [ID, "decide"], x)).status).toBe(400);
    expect((await handleInbox(req("POST", { action: "approve" }), [`${ID},${ID2}`, "decide"], x)).status).toBe(404);
    expect((await handleInbox(req("POST", { action: "approve" }), ["all", "decide"], x)).status).toBe(404);
    expect(x.fetchFn).not.toHaveBeenCalled();
  });
  it("validates the list reply: a bad item or an extra key on cost fails as 502, a good one passes", async () => {
    const good = { ...QUOTE, cost: { estimateUsd: 0.04, dayLeftUsd: 0.75 } };
    const ok = await handleInbox(req("GET"), [], d(vi.fn(async () => Response.json({ items: [good] }))));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ items: [good] });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await handleInbox(req("GET"), [], d(vi.fn(async () => Response.json({ items: [{ ...QUOTE, gate: "nope" }] }))))).status).toBe(502);
    const stray = await handleInbox(req("GET"), [], d(vi.fn(async () => Response.json({ items: [{ ...QUOTE, apiKey: "sk-LEAK" }] }))));
    expect(JSON.stringify(await stray.json())).not.toContain("sk-LEAK");
    err.mockRestore();
  });
});
