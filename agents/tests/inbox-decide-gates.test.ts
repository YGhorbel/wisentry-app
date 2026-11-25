import { describe, expect, it, vi } from "vitest";
import { createInboxRoutes } from "../src/inbox/routes";
import { ITEM_TTL_MS, type GatePayload } from "../src/inbox/schema";
import { memoryInboxStore } from "../src/inbox/store";
import { memoryInsightStore } from "../src/insights/store";
import { memorySpendStore } from "../src/spend/store";

/**
 * Queue 6 item 2 (Q16): approve unblocks what each gate guards, decline records the answer and leaves it blocked.
 * Every answer is written to the inbox store with who (the gateway's user) and when (the service clock).
 */
const token = "t".repeat(32);
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const T0 = new Date("2026-11-16T10:00:00Z");

function mk(now: () => Date = () => T0) {
  const inbox = memoryInboxStore(), spend = memorySpendStore();
  const resumeWorkflow = vi.fn(async () => {});
  const routes = createInboxRoutes({ svc: { inbox, insights: memoryInsightStore(), spend, caps: { projectUsd: 5, totalUsd: 50 }, clock: now, resumeWorkflow }, internalToken: token, startExplore: async () => ({ started: true, status: "suspended" }) }) as unknown as Route[];
  const decide = async (id: string, action: string) => {
    const h = new Headers({ authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": "proj-a" });
    const c = { req: { url: `http://x/inbox/${id}/decide`, header: (n: string) => h.get(n) ?? undefined, param: () => id, json: async () => ({ action }) }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
    const res = await routes.find((r) => r.method === "POST" && r.path === "/inbox/:id/decide")!.handler(c);
    return { status: res.status, body: await res.json() };
  };
  const open = async (p: GatePayload, runKind = "k") => (await inbox.open({ projectId: "proj-a", runKind, runId: `r-${Math.random()}`, now: T0, ...p })).id;
  return { inbox, spend, resumeWorkflow, decide, open };
}

const QUOTE: GatePayload = { gate: "quote", detail: { usd: 0.3 }, resume: { kind: "workflow", workflowId: "insightExplore", runId: "wf-1", stepId: "quote", actions: ["approve", "decline"] } };
const CAP: GatePayload = { gate: "monthly_cap", detail: { reason: "monthly_cap", raiseUsd: 5 }, resume: { kind: "limit", actions: ["raise_limit", "wait"] } };
const BRIEF: GatePayload = { gate: "brief_change", detail: { version: 3 }, resume: { kind: "none", actions: ["approve", "decline"] } };
const ALERT: GatePayload = { gate: "alert", detail: { alertId: "al-1", rule: "visibility_drop" }, resume: { kind: "none", actions: ["acknowledge", "dismiss"] } };

async function expectRecorded(m: ReturnType<typeof mk>, id: string, status: "approved" | "declined") {
  expect(await m.inbox.get("proj-a", id)).toMatchObject({ status, decidedBy: "alice", decidedAt: T0 });
}

describe("inbox approve and decline, per gate", () => {
  it("quote: approve continues the waiting run, and the answer is recorded with who and when", async () => {
    const m = mk(); const id = await m.open(QUOTE, "insight_explore");
    expect(await m.decide(id, "approve")).toEqual({ status: 200, body: { status: "approved" } });
    expect(m.resumeWorkflow).toHaveBeenCalledWith({ projectId: "proj-a", workflowId: "insightExplore", runId: "wf-1", stepId: "quote", resumeData: { approve: true } });
    await expectRecorded(m, id, "approved");
  });
  it("quote: decline tells the run it was declined, so it ends without spending", async () => {
    const m = mk(); const id = await m.open(QUOTE, "insight_explore");
    expect(await m.decide(id, "decline")).toEqual({ status: 200, body: { status: "declined" } });
    expect(m.resumeWorkflow).toHaveBeenCalledWith(expect.objectContaining({ resumeData: { approve: false } }));
    await expectRecorded(m, id, "declined");
  });
  it("monthly_cap: raising the limit lifts the project's cap; waiting leaves it where it was", async () => {
    const m = mk();
    const raise = await m.open(CAP, "spend_cap");
    expect((await m.decide(raise, "raise_limit")).body).toEqual({ status: "approved" });
    expect(await m.spend.limit("proj-a")).toBe(10);
    await expectRecorded(m, raise, "approved");
    const wait = await m.open(CAP, "spend_cap");
    expect((await m.decide(wait, "wait")).body).toEqual({ status: "declined" });
    expect(await m.spend.limit("proj-a")).toBe(10);
    await expectRecorded(m, wait, "declined");
    expect(m.resumeWorkflow).not.toHaveBeenCalled();
  });
  it("brief_change: approve and decline are recorded, and nothing runs", async () => {
    const m = mk(); const a = await m.open(BRIEF), b = await m.open(BRIEF);
    expect((await m.decide(a, "approve")).body).toEqual({ status: "approved" });
    expect((await m.decide(b, "decline")).body).toEqual({ status: "declined" });
    await expectRecorded(m, a, "approved"); await expectRecorded(m, b, "declined");
    expect(m.resumeWorkflow).not.toHaveBeenCalled();
  });
  it("alert: acknowledge and dismiss are recorded, and nothing runs", async () => {
    const m = mk(); const a = await m.open(ALERT, "monitor_alert"), b = await m.open(ALERT, "monitor_alert");
    expect((await m.decide(a, "acknowledge")).body).toEqual({ status: "approved" });
    expect((await m.decide(b, "dismiss")).body).toEqual({ status: "declined" });
    await expectRecorded(m, a, "approved"); await expectRecorded(m, b, "declined");
  });
  it("capability_request: dismiss is recorded as declined, nothing runs, and approve is refused (dismiss is its only action)", async () => {
    const CAPREQ: GatePayload = { gate: "capability_request", detail: { topic_id: "revenue", gap_type: "not_known_yet", widget_group: "none", closest_widget_id: "none", reason: "no_match" }, resume: { kind: "none", actions: ["dismiss"] } };
    const m = mk(); const id = await m.open(CAPREQ, "chat_capability");
    expect((await m.decide(id, "approve")).status).toBe(400);
    expect((await m.decide(id, "dismiss")).body).toEqual({ status: "declined" });
    await expectRecorded(m, id, "declined");
    expect(m.resumeWorkflow).not.toHaveBeenCalled();
  });
  it("a declined item cannot be approved afterwards: the action stays blocked", async () => {
    const m = mk(); const id = await m.open(QUOTE, "insight_explore");
    await m.decide(id, "decline");
    expect((await m.decide(id, "approve")).status).toBe(409);
    expect(m.resumeWorkflow).toHaveBeenCalledTimes(1);
    await expectRecorded(m, id, "declined");
  });
  it("an item past its time is not approved, even before the reaper has closed it", async () => {
    const late = new Date(T0.getTime() + ITEM_TTL_MS);
    const m = mk(() => late); const id = await m.open(QUOTE, "insight_explore");
    expect((await m.decide(id, "approve")).status).toBe(409);
    expect(m.resumeWorkflow).not.toHaveBeenCalled();
    expect((await m.inbox.get("proj-a", id))?.status).toBe("open"); // the reaper expires it and cancels the run
  });
});
