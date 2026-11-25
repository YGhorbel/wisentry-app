"use client";

import { useChat } from "@ai-sdk/react";
import { generateId } from "ai";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/shadcn/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/shadcn/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { SAMPLE_RUNS, type PanelItem, type PlaygroundView as Playground } from "@/lib/studio";
import { answerStateMessage, fromPlaygroundMessages, userTextOf, type StudioUIMessage } from "@/lib/studio/chat-parts";
import { studioTransport, toAskBody, UnsendableTurnError } from "@/lib/studio/chat-transport";
import { allowedSet, allowsWidget } from "@/lib/studio/classes";
import { closest, matchIntent } from "@/lib/studio/intents";
import type { AnswerKind } from "./AnswerStates";
import { useClassView } from "./class-view";
import { ChatThread } from "./ChatThread";
import { Composer } from "./Composer";
import { answerOf } from "./MessageParts";
import { ResultBody, ResultPanel } from "./ResultPanel";
import { useInbox } from "./useInbox";
import { SampleBadge } from "@/components/app/states";

type Props = {
  playground: Playground & { sample?: boolean };
  /** A question asked on the Studio home; sent once on mount. */
  firstQuestion?: string;
  /** Q3 (#265): read the live inbox so gap rows show their request state. Off by default: sample playgrounds make no inbox call. */
  liveInbox?: boolean;
};

/** HTTP failures, mapped as `askStudio` maps them. The error's own message (the response body) is never shown. */
function failedKind(error: unknown): AnswerKind {
  if (error instanceof UnsendableTurnError) return "bad_input";
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return status === 400 ? "bad_input" : status === 429 ? "rate_limited" : "error";
}

/**
 * Playground page body: the founder chat shell (founder chat step 4). `useChat` sends the last turn to the v0 ask route (H28) and
 * streams its answer into the thread. A drawable answer adds the fixed "Here is ..." line with a result card and opens it in the panel;
 * every other answer is a state in the thread. Answers the browser can give itself (not in class, an unreadable question) make no
 * request. The question stays in memory: no URL, no storage, no log.
 */
export function PlaygroundView({ playground, firstQuestion, liveInbox }: Props) {
  const [value, setValue] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const returnFocus = useRef(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const lastQuestion = useRef("");
  const sentFirst = useRef(false);
  const mobile = useIsMobile();
  const view = useClassView(); // C5: null until the class view loads, and then nothing is filtered
  const nearest = (text: string) => closest(text, 3, allowedSet(view));
  const transport = useMemo(() => studioTransport(), []);
  const { messages, sendMessage, setMessages, status, stop, regenerate, addToolApprovalResponse } = useChat<StudioUIMessage>({
    transport,
    messages: fromPlaygroundMessages(playground.messages),
    onError: (error) => setMessages((prev) => [...prev, answerStateMessage(`local_${generateId()}`, failedKind(error), nearest(lastQuestion.current))]),
    onFinish: ({ message, isAbort, isError }) => {
      // A stopped answer says so, as a status with no Try again: nothing half-checked is shown as an answer.
      if (isAbort) return void setMessages((prev) => [...prev, answerStateMessage(`local_${generateId()}`, "stopped")]);
      if (isError) return;
      const answer = answerOf(message, lastQuestion.current, view);
      // #177 Q17: a partial answer names what it cannot answer first, in the thread; "Open result" opens it.
      if (answer.kind !== "drawn" || answer.missing.length > 0) return;
      opener.current = null;
      setOpenId(answer.item.id);
    },
  });
  const busy = status === "submitted" || status === "streaming";
  const { value: inboxValue } = useInbox(liveInbox === true);
  const inbox = inboxValue?.status === "ok" ? inboxValue.data.items : undefined;

  // Seeded panel items, then every drawn answer in the thread (its id carries the message id, so each turn is its own item).
  const items = useMemo(() => {
    const drawn: PanelItem[] = [];
    let question = "";
    for (const m of messages) {
      if (m.role === "user") question = userTextOf(m);
      const answer = m.role === "assistant" ? answerOf(m, question, view) : null;
      if (answer?.kind === "drawn") drawn.push(answer.item);
    }
    return [...playground.panelItems, ...drawn];
  }, [messages, view, playground.panelItems]);
  const item = items.find((p) => p.id === openId) ?? null;
  const open = Boolean(item);
  // No run record is linked to a message yet (ST4): the sample playground shows one illustrative footer.
  const lastAgent = playground.messages.filter((m) => m.role === "agent").at(-1);
  const sampleRuns = playground.sample && lastAgent ? { [lastAgent.id]: SAMPLE_RUNS.rows[1]! } : undefined;

  useEffect(() => {
    if (open && !mobile) panelRef.current?.focus();
  }, [open, item, mobile]);

  useEffect(() => {
    if (returnFocus.current && !open) {
      returnFocus.current = false;
      (opener.current ?? boxRef.current)?.focus();
    }
  }, [open]);

  const close = () => {
    setOpenId(null);
    returnFocus.current = true;
  };

  const send = (text: string) => {
    setValue("");
    setOpenId(null);
    lastQuestion.current = text;
    const turn: StudioUIMessage = { id: `local_${generateId()}`, role: "user", parts: [{ type: "text", text }] };
    const local = (kind: AnswerKind) => setMessages((prev) => [...prev, turn, answerStateMessage(`local_${generateId()}`, kind, nearest(text))]);
    // C5: a question for a widget the project's class hides is answered here, with no ask call.
    const matched = matchIntent(text);
    if (matched && !allowsWidget(view, matched.widgetId)) return local("not_in_class");
    if (!toAskBody(turn)) return local("bad_input");
    void sendMessage(turn);
  };

  useEffect(() => {
    if (!firstQuestion || sentFirst.current) return;
    // Deferred a tick: a strict-mode remount stops the chat in between, which would abort a request sent here directly.
    const t = setTimeout(() => {
      sentFirst.current = true;
      send(firstQuestion);
    }, 0);
    return () => clearTimeout(t);
    // Sent once on mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Chips and follow-ups prefill the composer and never send. */
  const prefill = (question: string) => {
    setValue(question);
    if (mobile) close();
    boxRef.current?.focus();
  };
  /**
   * Sends the founder's last turn again. `regenerate` from that user message drops everything after it (a half-streamed answer and the
   * error state), so the request is always the turn itself. A turn the route cannot take is not resent.
   */
  const retry = () => {
    const turn = messages.findLast((m) => m.role === "user");
    if (!turn || !toAskBody(turn)) return;
    void regenerate({ messageId: turn.id });
  };

  const content = (back: ReactNode, titleId?: string) =>
    item ? <ResultBody item={item} titleId={titleId} back={back} onAsk={prefill} /> : null;
  const backButton = (label: string, extra = "") => (
    <Button type="button" variant="ghost" onClick={close} className={`-ml-2 w-fit self-start ${extra}`}>
      {label}
    </Button>
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-2">
          <h1 className="min-w-0 text-2xl break-words sm:text-3xl">{playground.title}</h1>
          {playground.sample ? <SampleBadge /> : null}
        </div>
        <div className="mx-auto min-h-0 w-full max-w-2xl flex-1 overflow-y-auto">
          <ChatThread
            messages={messages}
            openPanelItemId={openId}
            runs={sampleRuns}
            inbox={inbox}
            busy={busy}
            onAsk={prefill}
            onRetry={retry}
            onOpen={(panelItemId) => {
              opener.current = null;
              setOpenId(panelItemId);
            }}
            onApproval={(id, approved) => void addToolApprovalResponse({ id, approved })}
            onToggleCard={(panelItemId, el) => {
              if (openId === panelItemId) return close();
              opener.current = el;
              setOpenId(panelItemId);
            }}
          />
        </div>
        <div className="mx-auto w-full max-w-2xl px-4 pb-4">
          <Composer ref={boxRef} value={value} onChange={setValue} onSubmit={send} disabled={busy} onStop={() => void stop()} />
        </div>
      </section>
      {open && !mobile ? (
        <ResultPanel ref={panelRef} onClose={close} busy={busy}>
          {content(backButton("Close panel"))}
        </ResultPanel>
      ) : null}
      <Sheet open={open && mobile} onOpenChange={(o) => (o ? null : close())}>
        <SheetContent side="right" showCloseButton={false} className="data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-none" aria-label="Result" aria-busy={busy || undefined}>
          <SheetTitle className="sr-only">Result</SheetTitle>
          <SheetDescription className="sr-only">Opened result from the chat</SheetDescription>
          <div className="min-h-0 flex-1 overflow-y-auto">{content(backButton("Back to chat", "min-h-11"))}</div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
