import { createHash } from "node:crypto";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { INBOX_ID } from "../inbox/schema";
import type { InboxStore } from "../inbox/store";
import { LEDGER_PROJECT_KEY } from "../ledger/guard";
import { CHAT_ASK_KEY, CHAT_RUN_KEY, ChatAskSchema, ChatRunId, type ChatAsk } from "./context";

/**
 * Founder chat step 7: "Ask the team to add this". The model may only repeat the gap the route put under CHAT_ASK_KEY; the founder
 * approves the call (requireApproval), then execute opens one capability_request inbox item with ids and enums only (Q3).
 * Nothing here logs: the input is ids and enums, and the chat around it is founder text.
 */
export const REQUEST_CAPABILITY_ID = "request_capability" as const;
export const CAPABILITY_GATE = "capability_request" as const;
export const CAPABILITY_RUN_KIND = "chat_capability" as const;

export const RequestCapabilityOutput = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("created"), itemId: z.string().regex(INBOX_ID) }),
  z.strictObject({ status: z.literal("already_open"), itemId: z.string().regex(INBOX_ID) }),
  z.strictObject({ status: z.literal("mismatch") }),
  z.strictObject({ status: z.literal("no_project") }),
]);
export type RequestCapabilityOutput = z.infer<typeof RequestCapabilityOutput>;

type Rc = { get(key: string): unknown };
export type RequestCapabilityDeps = {
  inbox: Pick<InboxStore, "open" | "list">;
  clock: () => Date;
  /** The project the gateway set; the model never names it. */
  projectOf?: (rc: Rc) => string | null;
};

export const projectOfContext = (rc: Rc): string | null => {
  const v = rc.get(LEDGER_PROJECT_KEY);
  return typeof v === "string" && v.trim() !== "" ? v : null;
};

/** The inbox run id: one item per approved tool call, so a replay of the same call finds the first item. */
export const capabilityRunId = (runId: string, toolCallId: string): string =>
  createHash("sha256").update(`${runId}\0${toolCallId}`).digest("hex").slice(0, 40);

const sameAsk = (a: ChatAsk, b: ChatAsk) =>
  a.topicId === b.topicId && a.gapType === b.gapType && a.widgetGroup === b.widgetGroup && a.closestWidgetId === b.closestWidgetId && a.reason === b.reason;

type Checked = { ok: true; projectId: string; ask: ChatAsk } | { ok: false; out: RequestCapabilityOutput };

export function createRequestCapabilityTool(deps: RequestCapabilityDeps) {
  const projectOf = deps.projectOf ?? projectOfContext;

  /** Project, then the gap: the model's input must parse and equal, field by field, what the route set. */
  const check = (input: unknown, rc: Rc | undefined): Checked => {
    const projectId = rc ? projectOf(rc) : null;
    if (!rc || !projectId) return { ok: false, out: { status: "no_project" } };
    const fromModel = ChatAskSchema.safeParse(input);
    const fromRoute = ChatAskSchema.safeParse(rc.get(CHAT_ASK_KEY));
    if (!fromModel.success || !fromRoute.success || !sameAsk(fromModel.data, fromRoute.data)) return { ok: false, out: { status: "mismatch" } };
    return { ok: true, projectId, ask: fromModel.data };
  };

  /** An open item on the same topic and gap, from any run: the team is already asked. */
  const openFor = async (projectId: string, ask: ChatAsk) => {
    const open = await deps.inbox.list(projectId, "open");
    return open.find((x) => x.gate === CAPABILITY_GATE && x.detail.topic_id === ask.topicId && x.detail.gap_type === ask.gapType);
  };

  return createTool({
    id: "request_capability",
    description: "Ask the Wisentry team to add a capability the founder found missing. Pass exactly the gap the founder clicked; the founder approves before anything is sent.",
    inputSchema: ChatAskSchema,
    outputSchema: RequestCapabilityOutput,
    requireApproval: true,
    // Runs before the founder is asked, on the first request only (Mastra skips it on resume). A throw here is logged by Mastra
    // and the call goes on to the founder, so execute repeats every check.
    beforeApproval: async (input, ctx) => {
      const ctxObj = ctx?.requestContext;
      const rc: Rc | undefined = ctxObj ? { get: (k) => ctxObj[k] } : undefined;
      const c = check(input, rc);
      if (!c.ok) return { proceed: false, output: c.out };
      const dup = await openFor(c.projectId, c.ask);
      if (dup) return { proceed: false, output: { status: "already_open", itemId: dup.id } };
      return undefined;
    },
    execute: async (input, context): Promise<RequestCapabilityOutput> => {
      const rc = context?.requestContext as Rc | undefined;
      const c = check(input, rc);
      if (!c.ok) return c.out;
      const run = ChatRunId.safeParse(rc!.get(CHAT_RUN_KEY));
      const toolCallId = context?.agent?.toolCallId;
      if (!run.success || !toolCallId) return { status: "no_project" };
      const runId = capabilityRunId(run.data, toolCallId);
      const dup = await openFor(c.projectId, c.ask);
      if (dup && dup.runId !== runId) return { status: "already_open", itemId: dup.id };
      const { ask } = c;
      const opened = await deps.inbox.open({
        projectId: c.projectId, runKind: CAPABILITY_RUN_KIND, runId, now: deps.clock(),
        gate: CAPABILITY_GATE,
        detail: { topic_id: ask.topicId, gap_type: ask.gapType, widget_group: ask.widgetGroup, closest_widget_id: ask.closestWidgetId, reason: ask.reason },
        resume: { kind: "none", actions: ["dismiss"] },
      });
      return { status: opened.created ? "created" : "already_open", itemId: opened.id };
    },
  });
}
