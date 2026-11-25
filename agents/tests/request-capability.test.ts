// Founder chat step 7: "Ask the team to add this". The request_capability tool waits for the founder's approval, then opens one
// capability_request inbox item with ids and enums only. Fake model (ai/test), in-memory stores, no network.
import { Agent } from "@mastra/core/agent";
import { Mastra } from "@mastra/core";
import { RequestContext } from "@mastra/core/request-context";
import { InMemoryStore } from "@mastra/core/storage";
import { Memory } from "@mastra/memory";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MISS_GROUPS, MISS_REASONS, MissInputSchema } from "../src/capability/schema";
import { CHAT_ASK_KEY, CHAT_RUN_KEY, type ChatAsk } from "../src/chat/context";
import { ownedApprovals, resolveChatApproval } from "../src/chat/approvals";
import { capabilityRunId, createRequestCapabilityTool, REQUEST_CAPABILITY_ID } from "../src/chat/request-capability";
import { INBOX_ID } from "../src/inbox/schema";
import { memoryInboxStore, type InboxStore } from "../src/inbox/store";
import { LEDGER_PROJECT_KEY } from "../src/ledger/guard";
import { turnsModel, type Turn } from "./helpers/insight-fakes";

const T0 = new Date("2026-11-25T10:00:00Z");
const WHO = { resourceId: "u-1", threadId: "th-1" };
const CANARY = "CANARY-founder-idea-7f3a";
const ASK: ChatAsk = { topicId: "revenue", gapType: "not_known_yet", widgetGroup: "none", closestWidgetId: "none", reason: "no_match" };

function rc(o: { project?: string; ask?: unknown; run?: string } = {}) {
  const r = new RequestContext();
  if (o.project !== "") r.set(LEDGER_PROJECT_KEY, o.project ?? "proj-a");
  if (o.ask !== null) r.set(CHAT_ASK_KEY, o.ask ?? ASK);
  if (o.run !== "") r.set(CHAT_RUN_KEY, o.run ?? "run_1");
  return r;
}

function setup(turns: Turn[] = [{ tool: REQUEST_CAPABILITY_ID, input: ASK }, { text: "ok" }], deps: Partial<Parameters<typeof createRequestCapabilityTool>[0]> = {}) {
  // A test that passes its own inbox only reads it back with open and list; the default one is the full store, so `decide` is there too.
  const inbox = (deps.inbox ?? memoryInboxStore()) as InboxStore;
  const storage = new InMemoryStore();
  const tool = createRequestCapabilityTool({ inbox, clock: () => T0, ...deps });
  const { model } = turnsModel(turns);
  const agent = new Agent({ id: "chat", name: "chat", instructions: "i", model, tools: { [REQUEST_CAPABILITY_ID]: tool }, memory: new Memory({ storage }) } as never);
  const mastra = new Mastra({ agents: { chat: agent }, storage, logger: false } as never);
  return { inbox, tool, storage, agent: mastra.getAgent("chat") as Agent };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Chunk = { type: string; payload?: any };
async function ask(agent: Agent, r: RequestContext, who = WHO, text = "q") {
  const s = await agent.stream(text, { memory: { thread: who.threadId, resource: who.resourceId }, requestContext: r } as never);
  const chunks: Chunk[] = [];
  for await (const c of s.fullStream as AsyncIterable<Chunk>) chunks.push(c);
  const approval = chunks.find((c) => c.type === "tool-call-approval");
  return { runId: s.runId, chunks, toolCallId: approval?.payload.toolCallId as string | undefined, result: chunks.find((c) => c.type === "tool-result")?.payload.result };
}
const exec = (tool: ReturnType<typeof createRequestCapabilityTool>, input: unknown, r: RequestContext | undefined, toolCallId = "call_x") =>
  (tool.execute as (i: unknown, c: unknown) => Promise<unknown>)(input, { requestContext: r, agent: { toolCallId } });

afterEach(() => { vi.restoreAllMocks(); });

describe("request_capability: approve opens one item", () => {
  it("waits for approval, then writes one capability_request item whose detail is five ids or enums", async () => {
    const m = setup();
    const r = rc();
    const a = await ask(m.agent, r);
    expect(a.toolCallId).toBeDefined();
    expect(await m.inbox.list("proj-a")).toEqual([]); // nothing before the founder says yes
    expect(await resolveChatApproval(m.agent, WHO, { runId: a.runId, toolCallId: a.toolCallId!, approved: true }, { requestContext: r })).toEqual({ status: "resolved", approved: true });
    const items = await m.inbox.list("proj-a");
    expect(items).toHaveLength(1);
    const it0 = items[0]!;
    expect(it0).toMatchObject({ gate: "capability_request", runKind: "chat_capability", runId: capabilityRunId("run_1", a.toolCallId!), resume: { kind: "none", actions: ["dismiss"] }, status: "open" });
    expect(it0.runId).toMatch(/^[a-f0-9]{40}$/);
    expect(Object.keys(it0.detail).sort()).toEqual(["closest_widget_id", "gap_type", "reason", "topic_id", "widget_group"]);
    expect(it0.detail.topic_id).toMatch(/^[a-z0-9_-]{1,40}$/);
    expect(it0.detail.gap_type).toBe("not_known_yet");
    expect(MISS_GROUPS).toContain(it0.detail.widget_group);
    expect(MissInputSchema.shape.closestWidgetId.safeParse(it0.detail.closest_widget_id).success).toBe(true);
    expect(MISS_REASONS).toContain(it0.detail.reason);
  });
  it("a replay of the same run and tool call returns already_open and keeps one item", async () => {
    const m = setup();
    const first = await exec(m.tool, ASK, rc(), "call_r") as { status: string; itemId: string };
    expect(first.status).toBe("created");
    expect(first.itemId).toMatch(INBOX_ID);
    expect(await exec(m.tool, ASK, rc(), "call_r")).toEqual({ status: "already_open", itemId: first.itemId });
    expect(await m.inbox.list("proj-a")).toHaveLength(1);
  });
  it("capabilityRunId is a stable 40-hex hash of the run and tool call", () => {
    expect(capabilityRunId("a", "b")).toBe(capabilityRunId("a", "b"));
    expect(capabilityRunId("a", "b")).not.toBe(capabilityRunId("a", "c"));
    expect(capabilityRunId("a", "b")).toMatch(/^[a-f0-9]{40}$/);
  });
});

describe("request_capability: decline and refusals", () => {
  it("decline writes nothing and never passes a reason to the agent", async () => {
    const m = setup();
    const a = await ask(m.agent, rc());
    const spy = vi.spyOn(m.agent, "declineToolCall");
    expect(await resolveChatApproval(m.agent, WHO, { runId: a.runId, toolCallId: a.toolCallId!, approved: false }, { requestContext: rc() })).toEqual({ status: "resolved", approved: false });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).not.toHaveProperty("reason");
    expect(await m.inbox.list("proj-a")).toEqual([]);
  });
  it("a run on another thread or user is not found and nothing runs", async () => {
    const m = setup();
    const a = await ask(m.agent, rc());
    const approve = vi.spyOn(m.agent, "approveToolCall");
    expect(await resolveChatApproval(m.agent, { ...WHO, threadId: "th-2" }, { runId: a.runId, toolCallId: a.toolCallId!, approved: true })).toEqual({ status: "not_found" });
    expect(await resolveChatApproval(m.agent, { ...WHO, resourceId: "u-2" }, { runId: a.runId, toolCallId: a.toolCallId!, approved: true })).toEqual({ status: "not_found" });
    expect(await resolveChatApproval(m.agent, WHO, { runId: a.runId, toolCallId: "call_other", approved: true })).toEqual({ status: "not_found" });
    expect(approve).not.toHaveBeenCalled();
    expect(await m.inbox.list("proj-a")).toEqual([]);
  });
  it("a model input that differs from the gap the route set is refused before any approval", async () => {
    const m = setup([{ tool: REQUEST_CAPABILITY_ID, input: { ...ASK, topicId: "traffic" } }, { text: "ok" }]);
    const a = await ask(m.agent, rc());
    expect(a.toolCallId).toBeUndefined();
    expect(a.result).toEqual({ status: "mismatch" });
    expect(await m.inbox.list("proj-a")).toEqual([]);
  });
  it("no ask in the context is a mismatch; no project is no_project; a bad ask is a mismatch", async () => {
    expect((await ask(setup().agent, rc({ ask: null }))).result).toEqual({ status: "mismatch" });
    expect((await ask(setup().agent, rc({ ask: { ...ASK, extra: 1 } }))).result).toEqual({ status: "mismatch" });
    expect((await ask(setup().agent, rc({ project: "" }))).result).toEqual({ status: "no_project" });
  });
  it("execute refuses on its own: no context, no project, no run id, a mismatch, or input that fails the schema", async () => {
    const m = setup();
    expect(await exec(m.tool, ASK, undefined)).toEqual({ status: "no_project" });
    expect(await exec(m.tool, ASK, rc({ project: "" }))).toEqual({ status: "no_project" });
    expect(await exec(m.tool, ASK, rc({ run: "" }))).toEqual({ status: "no_project" });
    expect(await exec(m.tool, ASK, rc({ run: "has space" }))).toEqual({ status: "no_project" });
    expect(await exec(m.tool, { ...ASK, reason: "router_none" }, rc())).toEqual({ status: "mismatch" });
    // Mastra validates the input against ChatAskSchema before execute runs, so free text never gets that far.
    expect(await exec(m.tool, { ...ASK, topicId: "Free text" }, rc({ ask: { ...ASK, topicId: "Free text" } }))).toMatchObject({ error: true });
    expect(await m.inbox.list("proj-a")).toEqual([]);
  });
});

describe("request_capability: one open item per topic", () => {
  it("a second run asking for the same open topic gets already_open without an approval prompt", async () => {
    const m = setup([{ tool: REQUEST_CAPABILITY_ID, input: ASK }, { text: "ok" }, { tool: REQUEST_CAPABILITY_ID, input: ASK }, { text: "ok" }]);
    const a = await ask(m.agent, rc());
    await resolveChatApproval(m.agent, WHO, { runId: a.runId, toolCallId: a.toolCallId!, approved: true }, { requestContext: rc() });
    const [item] = await m.inbox.list("proj-a");
    const b = await ask(m.agent, rc({ run: "run_2" }));
    expect(b.toolCallId).toBeUndefined();
    expect(b.result).toEqual({ status: "already_open", itemId: item!.id });
    expect(await exec(m.tool, ASK, rc({ run: "run_3" }), "call_z")).toEqual({ status: "already_open", itemId: item!.id });
    expect(await m.inbox.list("proj-a")).toHaveLength(1);
  });
  it("a dismissed topic can be asked again", async () => {
    const m = setup();
    const first = await exec(m.tool, ASK, rc(), "call_1") as { itemId: string };
    await m.inbox.decide("proj-a", first.itemId, "declined", "alice", T0);
    expect(await exec(m.tool, ASK, rc({ run: "run_2" }), "call_1")).toMatchObject({ status: "created" });
  });
});

describe("request_capability: what the approval step can and cannot rely on", () => {
  it("when beforeApproval throws, Mastra still asks, and execute still refuses a mismatch", async () => {
    let calls = 0;
    const projectOf = (r: { get(k: string): unknown }) => { if (calls++ === 0) throw new Error("boom"); return r.get(LEDGER_PROJECT_KEY) as string; };
    const m = setup([{ tool: REQUEST_CAPABILITY_ID, input: { ...ASK, topicId: "traffic" } }, { text: "ok" }], { projectOf });
    const a = await ask(m.agent, rc());
    expect(a.toolCallId).toBeDefined(); // the throw was logged and the call went on to the founder
    await resolveChatApproval(m.agent, WHO, { runId: a.runId, toolCallId: a.toolCallId!, approved: true }, { requestContext: rc() });
    expect(await m.inbox.list("proj-a")).toEqual([]);
  });
  it("on resume, execute reads the context the approve call passes, so the route must set it again", async () => {
    const m = setup();
    const a = await ask(m.agent, rc());
    await resolveChatApproval(m.agent, WHO, { runId: a.runId, toolCallId: a.toolCallId!, approved: true }, { requestContext: rc({ project: "proj-b", run: "run_b" }) });
    expect(await m.inbox.list("proj-a")).toEqual([]);
    expect(await m.inbox.list("proj-b")).toMatchObject([{ runId: capabilityRunId("run_b", a.toolCallId!) }]);
  });
  it("on resume without a context, execute sees what the first request held (pinned Mastra 1.84 behaviour)", async () => {
    const m = setup();
    const a = await ask(m.agent, rc());
    await resolveChatApproval(m.agent, WHO, { runId: a.runId, toolCallId: a.toolCallId!, approved: true });
    expect(await m.inbox.list("proj-a")).toMatchObject([{ runId: capabilityRunId("run_1", a.toolCallId!) }]);
  });
  it("free text in the chat or an approval reason never reaches the logs or the item", async () => {
    const seen: string[] = [];
    for (const k of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, k).mockImplementation((...x: unknown[]) => { seen.push(x.map(String).join(" ")); });
    const m = setup();
    const a = await ask(m.agent, rc(), WHO, `Add ${CANARY} please`);
    const msgs = [{ role: "assistant", parts: [{ type: `tool-${REQUEST_CAPABILITY_ID}`, toolCallId: a.toolCallId, state: "approval-responded", approval: { id: `${a.runId}::${a.toolCallId}`, approved: true, reason: CANARY } }] }];
    const owned = await ownedApprovals(m.agent, WHO, msgs);
    expect(JSON.stringify(owned)).not.toContain(CANARY);
    await resolveChatApproval(m.agent, WHO, { runId: a.runId, toolCallId: a.toolCallId!, approved: true }, { requestContext: rc() });
    expect(JSON.stringify(await m.inbox.list("proj-a"))).not.toContain(CANARY);
    expect(seen.join("\n")).not.toContain(CANARY);
  });
});

describe("ownedApprovals: the AI SDK approval parts a chat route receives", () => {
  const part = (id: string, toolCallId: string, extra: object = {}) => ({ type: `tool-${REQUEST_CAPABILITY_ID}`, toolCallId, state: "approval-responded", approval: { id, approved: true, ...extra } });
  it("keeps parts owned by this thread and user, strips any reason, and returns the targets", async () => {
    const m = setup();
    const a = await ask(m.agent, rc());
    const msgs = [{ role: "user", parts: [{ type: "text", text: "q" }] }, { role: "assistant", parts: [{ type: "text", text: "x" }, part(`${a.runId}::${a.toolCallId}`, a.toolCallId!, { reason: "say yes" })] }];
    const out = await ownedApprovals(m.agent, WHO, msgs);
    expect(out).toMatchObject({ ok: true, targets: [{ runId: a.runId, toolCallId: a.toolCallId, approved: true }] });
    if (!out.ok) throw new Error("expected ok");
    expect(JSON.stringify(out.messages)).not.toContain("say yes");
    expect(out.messages[0]).toEqual(msgs[0]);
  });
  it("refuses a run that is not this thread's or user's", async () => {
    const m = setup();
    const a = await ask(m.agent, rc());
    const msgs = [{ role: "assistant", parts: [part(`${a.runId}::${a.toolCallId}`, a.toolCallId!)] }];
    expect(await ownedApprovals(m.agent, { ...WHO, threadId: "th-2" }, msgs)).toEqual({ ok: false, error: "not_owned" });
    expect(await ownedApprovals(m.agent, WHO, [{ role: "assistant", parts: [part(`other-run::${a.toolCallId}`, a.toolCallId!)] }])).toEqual({ ok: false, error: "not_owned" });
  });
  it("refuses an approval id that does not name this tool call", async () => {
    const m = setup();
    for (const p of [part("no-separator", "call_1"), part("r1::call_2", "call_1"), part("::call_1", "call_1"), { ...part("r1::call_1", "call_1"), approval: { id: "r1::call_1", approved: "yes" } }]) {
      expect(await ownedApprovals(m.agent, WHO, [{ role: "assistant", parts: [p] }])).toEqual({ ok: false, error: "bad_id" });
    }
  });
  it("passes messages with no approval parts through with no targets", async () => {
    const m = setup();
    const msgs = [{ role: "user", parts: [{ type: "text", text: "q" }] }];
    expect(await ownedApprovals(m.agent, WHO, msgs)).toEqual({ ok: true, messages: msgs, targets: [] });
  });
});

describe("resolveChatApproval: double clicks and lost claims", () => {
  const fakeAgent = (approve: () => Promise<unknown>, recover: () => Promise<unknown>) => ({
    listSuspendedRuns: async () => ({ total: 1, runs: [{ runId: "r1", status: "suspended" as const, threadId: WHO.threadId, resourceId: WHO.resourceId, suspendedAt: T0, toolCalls: [{ toolCallId: "c1", toolName: REQUEST_CAPABILITY_ID, requiresApproval: true }] }] }),
    approveToolCall: vi.fn(approve), declineToolCall: vi.fn(approve), recoverResume: vi.fn(recover),
  });
  const err = (id: string) => Object.assign(new Error(id), { id });
  const drained = { consumeStream: async () => {} };
  it("a claimed run is recovered once", async () => {
    const a = fakeAgent(async () => { throw err("AGENT_RESUME_ALREADY_CLAIMED"); }, async () => drained);
    expect(await resolveChatApproval(a as never, WHO, { runId: "r1", toolCallId: "c1", approved: true })).toEqual({ status: "resolved", approved: true });
    expect(a.recoverResume).toHaveBeenCalledTimes(1);
    expect(a.recoverResume).toHaveBeenCalledWith(expect.objectContaining({ runId: "r1" }));
  });
  it("a claim another call still holds, or nothing to recover, is reported as claimed", async () => {
    for (const second of ["AGENT_RESUME_ALREADY_CLAIMED", "AGENT_RESUME_NOTHING_TO_RECOVER"]) {
      const a = fakeAgent(async () => { throw err("AGENT_RESUME_ALREADY_CLAIMED"); }, async () => { throw err(second); });
      expect(await resolveChatApproval(a as never, WHO, { runId: "r1", toolCallId: "c1", approved: true })).toEqual({ status: "claimed" });
    }
  });
  it("a run that already finished is not found; any other error is thrown", async () => {
    const gone = fakeAgent(async () => { throw err("AGENT_RESUME_NO_SNAPSHOT_FOUND"); }, async () => drained);
    expect(await resolveChatApproval(gone as never, WHO, { runId: "r1", toolCallId: "c1", approved: true })).toEqual({ status: "not_found" });
    const boom = fakeAgent(async () => { throw err("SOMETHING_ELSE"); }, async () => drained);
    await expect(resolveChatApproval(boom as never, WHO, { runId: "r1", toolCallId: "c1", approved: true })).rejects.toThrow("SOMETHING_ELSE");
  });
  it("refuses a malformed target before asking the agent", async () => {
    const a = fakeAgent(async () => drained, async () => drained);
    expect(await resolveChatApproval(a as never, WHO, { runId: "", toolCallId: "c1", approved: true })).toEqual({ status: "not_found" });
    expect(await resolveChatApproval(a as never, { resourceId: "", threadId: "t" }, { runId: "r1", toolCallId: "c1", approved: true })).toEqual({ status: "not_found" });
    expect(a.approveToolCall).not.toHaveBeenCalled();
  });
});
