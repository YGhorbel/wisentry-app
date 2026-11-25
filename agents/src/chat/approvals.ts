import type { Agent } from "@mastra/core/agent";
import { z } from "zod";

/**
 * Founder chat step 7: answering a waiting tool call. A run is only answered for the thread and user that own it (listSuspendedRuns
 * filtered by both), and never with a reason: a reason is founder text that Mastra would hand back to the model.
 */
export type ChatApprovalAgent = Pick<Agent, "listSuspendedRuns" | "approveToolCall" | "declineToolCall" | "recoverResume">;

const Id = z.string().min(1).max(200);
export const ChatOwner = z.strictObject({ resourceId: Id, threadId: Id });
export type ChatOwner = z.infer<typeof ChatOwner>;
export const ApprovalTarget = z.strictObject({ runId: Id, toolCallId: Id, approved: z.boolean() });
export type ApprovalTarget = z.infer<typeof ApprovalTarget>;

export type ResolveResult = { status: "resolved"; approved: boolean } | { status: "not_found" } | { status: "claimed" };
type Drainable = { consumeStream(): Promise<void> };

const SEP = "::";
const errId = (e: unknown) => (typeof e === "object" && e !== null && "id" in e ? String((e as { id: unknown }).id) : undefined);

async function owns(agent: ChatApprovalAgent, who: ChatOwner, runId: string, toolCallId: string): Promise<boolean> {
  const { runs } = await agent.listSuspendedRuns({ threadId: who.threadId, resourceId: who.resourceId });
  return runs.some((r) => r.runId === runId && r.threadId === who.threadId && r.resourceId === who.resourceId && r.toolCalls.some((t) => t.toolCallId === toolCallId));
}

/**
 * Approves or declines one waiting call. A double click (AGENT_RESUME_ALREADY_CLAIMED) is recovered once with recoverResume; if
 * that is refused too, another call holds the run and the answer is `claimed`. A run that already finished is `not_found`.
 * `take` reads the continued stream (the route pipes it to the founder); by default it is drained here.
 */
export async function resolveChatApproval(
  agent: ChatApprovalAgent, who: ChatOwner, target: ApprovalTarget,
  opts: { requestContext?: unknown; take?: (out: Drainable) => Promise<void> } = {},
): Promise<ResolveResult> {
  const w = ChatOwner.safeParse(who), t = ApprovalTarget.safeParse(target);
  if (!w.success || !t.success) return { status: "not_found" };
  const { runId, toolCallId, approved } = t.data;
  if (!(await owns(agent, w.data, runId, toolCallId))) return { status: "not_found" };
  const base = { runId, toolCallId, ...(opts.requestContext ? { requestContext: opts.requestContext } : {}) } as never;
  const take = opts.take ?? ((out: Drainable) => out.consumeStream());
  try {
    await take((approved ? await agent.approveToolCall(base) : await agent.declineToolCall(base)) as unknown as Drainable);
  } catch (e) {
    if (errId(e) === "AGENT_RESUME_NO_SNAPSHOT_FOUND") return { status: "not_found" };
    if (errId(e) !== "AGENT_RESUME_ALREADY_CLAIMED") throw e;
    try {
      await take((await agent.recoverResume({ runId, ...(opts.requestContext ? { requestContext: opts.requestContext } : {}) } as never)) as unknown as Drainable);
    } catch (e2) {
      if (errId(e2) === "AGENT_RESUME_ALREADY_CLAIMED" || errId(e2) === "AGENT_RESUME_NOTHING_TO_RECOVER") return { status: "claimed" };
      throw e2;
    }
  }
  return { status: "resolved", approved };
}

const isToolPart = (p: unknown): p is Record<string, unknown> => {
  const type = (p as { type?: unknown } | null)?.type;
  return typeof type === "string" && (type.startsWith("tool-") || type === "dynamic-tool");
};
const Responded = z.object({ toolCallId: Id, approval: z.object({ id: z.string().max(402), approved: z.boolean() }) });

export type OwnedApprovals = { ok: true; messages: unknown[]; targets: ApprovalTarget[] } | { ok: false; error: "bad_id" | "not_owned" };

/**
 * Reads the AI SDK approval answers in a chat request (assistant parts with state approval-responded, id `runId::toolCallId`, as
 * @mastra/ai-sdk 1.12 reads them) and checks each run belongs to this thread and user. Returns the messages with every reason removed.
 */
export async function ownedApprovals(agent: ChatApprovalAgent, who: ChatOwner, messages: unknown[]): Promise<OwnedApprovals> {
  const w = ChatOwner.safeParse(who);
  if (!w.success) return { ok: false, error: "not_owned" };
  const targets: ApprovalTarget[] = [];
  const out: unknown[] = [];
  for (const m of messages) {
    const msg = m as { role?: unknown; parts?: unknown };
    if (msg?.role !== "assistant" || !Array.isArray(msg.parts)) { out.push(m); continue; }
    const parts: unknown[] = [];
    for (const p of msg.parts) {
      if (!isToolPart(p) || p.state !== "approval-responded") { parts.push(p); continue; }
      const r = Responded.safeParse(p);
      if (!r.success) return { ok: false, error: "bad_id" };
      const { id, approved } = r.data.approval;
      const cut = id.lastIndexOf(SEP);
      const runId = cut > 0 ? id.slice(0, cut) : "", toolCallId = cut > 0 ? id.slice(cut + SEP.length) : "";
      if (!Id.safeParse(runId).success || toolCallId !== r.data.toolCallId) return { ok: false, error: "bad_id" };
      targets.push({ runId, toolCallId, approved });
      parts.push({ ...p, approval: { id, approved } });
    }
    out.push({ ...msg, parts });
  }
  for (const t of targets) if (!(await owns(agent, w.data, t.runId, t.toolCallId))) return { ok: false, error: "not_owned" };
  return { ok: true, messages: out, targets };
}
