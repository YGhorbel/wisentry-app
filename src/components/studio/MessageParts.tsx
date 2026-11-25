"use client";

import { isToolUIPart, type DynamicToolUIPart } from "ai";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import type { InboxItem } from "@/lib/dashboard/inbox";
import type { WidgetId } from "@/lib/dashboard/widget-registry";
import type { PanelItem } from "@/lib/studio";
import { INBOX_HREF, REQUEST_COPY } from "@/lib/studio/ask-state";
import { PROGRESS_COPY } from "@/lib/studio/chat-answer";
import {
  answerDataOf,
  answerStateOf,
  approvalOf,
  isBadVisualise,
  progressOf,
  requestPartOf,
  seedOf,
  toolErrorOf,
  visualisePartOf,
  type StudioPart,
  type StudioUIMessage,
} from "@/lib/studio/chat-parts";
import { allowedSet, allowsWidget, type ClassView } from "@/lib/studio/classes";
import { closest, matchIntent } from "@/lib/studio/intents";
import { partialAnswer, type NotYetTopic } from "@/lib/studio/partial";
import { AnswerBlock } from "./AnswerBlock";
import { AnswerState, answerKindFor, type AnswerKind } from "./AnswerStates";
import { ApprovalCard } from "./ApprovalCard";
import { replyFor } from "./ask-client";
import { useClassView } from "./class-view";
import { ResultCardButton } from "./ResultCardButton";
import { drawable } from "./ResultPanel";
import { ToolErrorCard } from "./ToolErrorCard";

/** What an assistant message's `tool-visualise` answer comes to, once it has finished. */
export type Answer =
  | { kind: "none" }
  | { kind: "drawn"; item: PanelItem; missing: NotYetTopic[]; closest: WidgetId[] }
  | { kind: "state"; state: AnswerKind; closest: WidgetId[] };

const isVisualise = (p: StudioPart) => p.type === "tool-visualise" && p.state === "output-available";

/**
 * The D8.6 gate for the chat: one finished `tool-visualise` part that passes `VisualisePartSchema` and `drawable()`, for a widget the
 * project's class shows. More than one part, or one that fails a schema, is the bad_data state. `question` is the user turn this
 * message answers: it is only compared (closest questions, the partial answer check), never shown.
 */
export function answerOf(message: StudioUIMessage, question: string, view: ClassView | null): Answer {
  const parts = message.role === "assistant" ? message.parts.filter(isVisualise) : [];
  if (parts.length === 0) return { kind: "none" };
  const near = closest(question, 3, allowedSet(view));
  const part = parts.length === 1 ? visualisePartOf(parts[0]!) : null;
  if (!part || parts.some(isBadVisualise)) return { kind: "state", state: "error", closest: near };
  // Only the ask route's stream reaches `useChat` with a `tool-visualise` part, so it carries the ask origin.
  const drawn = drawable({ origin: "studio-ask", part });
  if (!drawn) return { kind: "state", state: answerKindFor(part.output), closest: near };
  if (!allowsWidget(view, drawn.widgetId)) return { kind: "state", state: "not_in_class", closest: near };
  const item = { ...drawn, id: `${drawn.id}_${message.id}` };
  return { kind: "drawn", item, missing: partialAnswer(question, matchIntent(question)).missing, closest: closest(question, 4) };
}

type Props = {
  message: StudioUIMessage;
  /** The user turn this message answers. Compared only, never displayed. */
  question?: string;
  openPanelItemId?: string | null;
  onToggleCard: (panelItemId: string, opener: HTMLButtonElement) => void;
  onApproval: (id: string, approved: boolean) => void;
  onAsk: (question: string) => void;
  /** Offered on failure states; only the latest message gets one. */
  onRetry?: () => void;
  /** Opens a drawn item from the partial answer's "Open result". */
  onOpen?: (panelItemId: string) => void;
  busy?: boolean;
  /** This message is the answer still streaming in: its latest progress step shows until the answer lands. */
  streaming?: boolean;
  footer?: ReactNode;
  /** The project's inbox, for the gap rows' request state (Q3, #265). */
  inbox?: readonly InboxItem[];
};

const line = "text-sm text-(--app-text-muted)";

/**
 * One chat message as a bubble (founder chat step 4). Plain text only, no markdown. Assistant text parts are never rendered (no agent
 * prose, #158 D8.6): the only reply line is `replyFor(item)`. Tool inputs, error text and approval reasons are never shown, and an
 * unknown part renders nothing. Returns null when nothing in the message is visible.
 */
export function MessageParts({ message, question = "", openPanelItemId, onToggleCard, onApproval, onAsk, onRetry, onOpen, busy, streaming, footer, inbox }: Props) {
  const view = useClassView();
  const nodes: ReactNode[] = [];
  const seed = seedOf(message);
  const card = (key: string, title: string, panelItemId: string) => (
    <ResultCardButton
      key={key}
      title={title}
      expanded={openPanelItemId === panelItemId}
      onToggle={(opener) => onToggleCard(panelItemId, opener)}
    />
  );
  if (seed) {
    nodes.push(<p key="seed">{seed.text}</p>);
    seed.resultCards.forEach((c) => nodes.push(card(c.id, c.title, c.panelItemId)));
  }
  const answerNode = (answer: Answer): ReactNode => {
    if (answer.kind === "none") return null;
    if (answer.kind === "state") return <AnswerState kind={answer.state} closest={answer.closest} onAsk={onAsk} onRetry={onRetry} />;
    const { item, missing } = answer;
    return (
      <>
        <p>{replyFor(item)}</p>
        {card("result", item.title, item.id)}
        {missing.length > 0 ? (
          <div className="mt-3">
            <AnswerState
              kind="partial"
              closest={answer.closest}
              onAsk={onAsk}
              partial={{ title: item.title, widgetId: item.widgetId, missing, onOpen: () => onOpen?.(item.id) }}
            />
          </div>
        ) : null}
      </>
    );
  };

  let answered = false;
  // Set inside the loop below: the cast keeps TS from narrowing it to null after the callback.
  let step = null as keyof typeof PROGRESS_COPY | null;
  const hasAnswer = message.parts.some((p) => p.type === "data-answer");
  message.parts.forEach((p, i) => {
    const key = `p${i}`;
    if (p.type === "text") {
      if (message.role === "user") nodes.push(<p key={key}>{p.text}</p>);
      return;
    }
    const data = answerDataOf(p);
    if (data === "bad") return void nodes.push(<ToolErrorCard key={key} toolName="answer" onRetry={onRetry} />);
    if (data) return void nodes.push(<AnswerBlock key={key} data={data} inbox={inbox} />);
    if (p.type === "data-answer-progress") {
      step = progressOf(p) ?? step;
      return;
    }
    if (isVisualise(p)) {
      if (!answered) nodes.push(<Fragment key={key}>{answerNode(answerOf(message, question, view))}</Fragment>);
      answered = true;
      return;
    }
    const state = answerStateOf(p);
    if (state) {
      nodes.push(<AnswerState key={key} kind={state.kind} closest={state.suggestions} onAsk={onAsk} onRetry={onRetry} />);
      return;
    }
    const approval = approvalOf(p);
    if (approval) {
      nodes.push(
        <ApprovalCard
          key={key}
          toolName={approval.toolName}
          disabled={busy}
          onApprove={() => onApproval(approval.id, true)}
          onDeny={() => onApproval(approval.id, false)}
        />,
      );
      return;
    }
    // Q3 (#265): the request's result as fixed copy. Before toolErrorOf, so its error reads as "not sent", not as a step that failed.
    const request = requestPartOf(p);
    if (request) {
      const copy = REQUEST_COPY[request];
      nodes.push(
        <p key={key} role="status" className={`${line} flex min-w-0 flex-wrap items-center gap-2`}>
          <span>{copy.line}</span>
          {copy.link ? <Link href={INBOX_HREF} className="underline underline-offset-2">{copy.link}</Link> : null}
        </p>,
      );
      return;
    }
    const failed = toolErrorOf(p);
    if (failed) return void nodes.push(<ToolErrorCard key={key} toolName={failed.toolName} onRetry={onRetry} />);
    const decided = decidedLine(p);
    if (decided) nodes.push(<p key={key} role="status" className={line}>{decided}</p>);
  });
  // Only the steps stream; the answer appears whole once the Verifier is done, and then the step line goes.
  if (streaming && step && !hasAnswer) nodes.push(<p key="progress" role="status" className={line}>{PROGRESS_COPY[step]}</p>);
  if (nodes.length === 0 && !footer) return null;

  const user = message.role === "user";
  return (
    <div className={user ? "flex justify-end" : "flex justify-start"}>
      <div
        className={`min-w-0 max-w-[85%] break-words rounded-2xl border border-(--app-divider) px-4 py-3 text-base ${
          user ? "bg-(--app-sidebar)" : "bg-white"
        }`}
      >
        {nodes}
        {footer}
      </div>
    </div>
  );
}

/** A tool call the founder already answered: one fixed line. */
function decidedLine(p: StudioPart): string | null {
  if (!isToolUIPart(p)) return null;
  const t = p as DynamicToolUIPart;
  if (t.state === "output-denied" || (t.state === "approval-responded" && !t.approval.approved)) return "Skipped. Nothing was sent.";
  if (t.state === "approval-responded") return "Allowed. Working on it.";
  return null;
}
