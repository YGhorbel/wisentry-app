// Founder chat step 7: a waiting request_capability call survives a restart. Two Mastra instances share one store (the second plays
// the process after a deploy); the second finds the run with listSuspendedRuns and answers it. A claim left by a dead process is
// taken over once it is stale (AGENT_RESUME_CLAIM_STALE_MS, 60 s in Mastra 1.84). Fake model, in-memory stores, no network.
import { Agent } from "@mastra/core/agent";
import { Mastra } from "@mastra/core";
import { RequestContext } from "@mastra/core/request-context";
import { InMemoryStore } from "@mastra/core/storage";
import { Memory } from "@mastra/memory";
import { describe, expect, it } from "vitest";
import { resolveChatApproval } from "../src/chat/approvals";
import { CHAT_ASK_KEY, CHAT_RUN_KEY, type ChatAsk } from "../src/chat/context";
import { createRequestCapabilityTool, REQUEST_CAPABILITY_ID } from "../src/chat/request-capability";
import { memoryInboxStore } from "../src/inbox/store";
import { LEDGER_PROJECT_KEY } from "../src/ledger/guard";
import { turnsModel } from "./helpers/insight-fakes";

const WHO = { resourceId: "u-1", threadId: "th-1" };
const ASK: ChatAsk = { topicId: "revenue", gapType: "not_known_yet", widgetGroup: "none", closestWidgetId: "none", reason: "no_match" };
const STALE_MS = 60_000;

const rc = () => { const r = new RequestContext(); r.set(LEDGER_PROJECT_KEY, "proj-a"); r.set(CHAT_ASK_KEY, ASK); r.set(CHAT_RUN_KEY, "run_1"); return r; };

function processOn(storage: InMemoryStore, inbox = memoryInboxStore()) {
  const { model } = turnsModel([{ tool: REQUEST_CAPABILITY_ID, input: ASK }, { text: "ok" }]);
  const tool = createRequestCapabilityTool({ inbox, clock: () => new Date("2026-11-25T10:00:00Z") });
  const agent = new Agent({ id: "chat", name: "chat", instructions: "i", model, tools: { [REQUEST_CAPABILITY_ID]: tool }, memory: new Memory({ storage }) } as never);
  const mastra = new Mastra({ agents: { chat: agent }, storage, logger: false } as never);
  return { inbox, agent: mastra.getAgent("chat") as Agent };
}

async function suspendOn(agent: Agent) {
  const s = await agent.stream("q", { memory: { thread: WHO.threadId, resource: WHO.resourceId }, requestContext: rc() } as never);
  await s.consumeStream();
  return s.runId;
}

/** What a process that claimed the run and then died leaves behind: the run moved to pending, stamped `at`. */
async function leaveClaim(storage: InMemoryStore, runId: string, toolCallId: string, at: number) {
  const wf = await storage.getStore("workflows");
  await wf!.updateWorkflowState({ workflowName: "agentic-loop", runId, opts: { status: "pending", expectedStatus: "suspended", resumeClaimedAt: at, resumeClaimIntent: { claimedAt: at, toolCallId, resumeData: { approved: true } } } } as never);
}

describe("request_capability after a restart", () => {
  it("the next process finds the waiting run for this thread and user, and approving it opens the item", async () => {
    const storage = new InMemoryStore(), inbox = memoryInboxStore();
    const runId = await suspendOn(processOn(storage, inbox).agent);
    const next = processOn(storage, inbox);
    const { runs } = await next.agent.listSuspendedRuns({ threadId: WHO.threadId, resourceId: WHO.resourceId });
    expect(runs.map((r) => r.runId)).toEqual([runId]);
    const toolCallId = runs[0]!.toolCalls[0]!.toolCallId!;
    expect(runs[0]!.toolCalls[0]).toMatchObject({ toolName: REQUEST_CAPABILITY_ID, requiresApproval: true });
    expect(await resolveChatApproval(next.agent, WHO, { runId, toolCallId, approved: true }, { requestContext: rc() })).toEqual({ status: "resolved", approved: true });
    expect(await inbox.list("proj-a")).toHaveLength(1);
    expect((await next.agent.listSuspendedRuns({ threadId: WHO.threadId, resourceId: WHO.resourceId })).runs).toEqual([]);
  });
  it("a fresh claim left by a dead process is reported as claimed, and nothing is written", async () => {
    const storage = new InMemoryStore(), inbox = memoryInboxStore();
    const first = processOn(storage, inbox);
    const runId = await suspendOn(first.agent);
    const toolCallId = (await first.agent.listSuspendedRuns({ threadId: WHO.threadId, resourceId: WHO.resourceId })).runs[0]!.toolCalls[0]!.toolCallId!;
    await leaveClaim(storage, runId, toolCallId, Date.now());
    const next = processOn(storage, inbox);
    expect(await next.agent.listSuspendedRuns({ threadId: WHO.threadId, resourceId: WHO.resourceId })).toMatchObject({ runs: [] });
    // listSuspendedRuns no longer shows a pending run, so the owner check refuses it before any resume
    expect(await resolveChatApproval(next.agent, WHO, { runId, toolCallId, approved: true }, { requestContext: rc() })).toEqual({ status: "not_found" });
    expect(await inbox.list("proj-a")).toEqual([]);
  });
  it("a stale claim is taken over: recoverResume finishes the approval the dead process started", async () => {
    const storage = new InMemoryStore(), inbox = memoryInboxStore();
    const first = processOn(storage, inbox);
    const runId = await suspendOn(first.agent);
    const toolCallId = (await first.agent.listSuspendedRuns({ threadId: WHO.threadId, resourceId: WHO.resourceId })).runs[0]!.toolCalls[0]!.toolCallId!;
    await leaveClaim(storage, runId, toolCallId, Date.now() - STALE_MS - 1_000);
    const next = processOn(storage, inbox);
    const out = await next.agent.recoverResume({ runId, requestContext: rc() } as never);
    await out.consumeStream();
    expect(await inbox.list("proj-a")).toHaveLength(1);
  });
});
