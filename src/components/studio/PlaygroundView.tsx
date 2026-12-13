"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/shadcn/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/shadcn/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import type { WidgetId } from "@/lib/dashboard/widget-registry";
import { SAMPLE_RUNS, type AskBody, type PanelItem, type PlaygroundMessage, type PlaygroundView as Playground } from "@/lib/studio";
import { allowedSet, allowsWidget } from "@/lib/studio/classes";
import { closest, matchIntent } from "@/lib/studio/intents";
import { partialAnswer } from "@/lib/studio/partial";
import { AnswerState, answerKindFor, type AnswerKind, type PartialProps } from "./AnswerStates";
import { useClassView } from "./class-view";
import { askStudio, replyFor } from "./ask-client";
import { ChatThread } from "./ChatThread";
import { Composer } from "./Composer";
import { ResultBody, ResultPanel, drawable } from "./ResultPanel";
import { SampleBadge } from "@/components/app/states";

type Pending = { kind: AnswerKind; closest: WidgetId[]; partial?: PartialProps };
type Props = {
  playground: Playground & { sample?: boolean };
  /** A question asked on the Studio home; sent once on mount. */
  firstQuestion?: string;
};

/**
 * Playground page body. A send goes to the v0 ask route (H28): a drawable answer adds the fixed "Here is ..." line with a result card
 * and opens it in the panel; anything else opens the panel on its state. The question stays in memory: no URL, no storage, no log.
 */
export function PlaygroundView({ playground, firstQuestion }: Props) {
  const [messages, setMessages] = useState<PlaygroundMessage[]>(playground.messages);
  const [items, setItems] = useState<PanelItem[]>(playground.panelItems);
  const [value, setValue] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const returnFocus = useRef(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const lastAsk = useRef<{ body: AskBody; text: string } | null>(null);
  const sentFirst = useRef(false);
  const seq = useRef(0);
  const mobile = useIsMobile();
  const view = useClassView(); // C5: null until the class view loads, and then nothing is filtered
  const item = items.find((p) => p.id === openId) ?? null;
  const open = Boolean(item || pending);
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
    setPending(null);
    returnFocus.current = true;
  };

  const ask = async (body: AskBody, text: string) => {
    lastAsk.current = { body, text };
    const near = closest(text, 3, allowedSet(view));
    const turn = ++seq.current;
    setOpenId(null);
    // C5: a question for a widget the project's class hides is answered here, with no ask call.
    const matched = matchIntent(text);
    if (matched && !allowsWidget(view, matched.widgetId)) return setPending({ kind: "not_in_class", closest: near });
    setPending({ kind: "loading", closest: near });
    const outcome = await askStudio(body);
    if (turn !== seq.current) return;
    if (outcome.kind === "failed") {
      const kind: AnswerKind = outcome.state === "bad_input" || outcome.state === "rate_limited" ? outcome.state : "error";
      return setPending({ kind, closest: near });
    }
    const drawn = drawable(outcome.asked);
    if (!drawn) return setPending({ kind: answerKindFor(outcome.asked.part.output), closest: near });
    if (!allowsWidget(view, drawn.widgetId)) return setPending({ kind: "not_in_class", closest: near });
    const panelItemId = `${drawn.id}_${turn}`;
    const now = new Date().toISOString();
    setItems((prev) => [...prev, { ...drawn, id: panelItemId }]);
    setMessages((prev) => [
      ...prev,
      {
        id: `local_${turn}_agent`, role: "agent", text: replyFor(drawn), createdAt: now, claimIds: [],
        resultCards: [{ id: `crd_${turn}`, widgetId: drawn.widgetId, title: drawn.title, panelItemId }],
      },
    ]);
    opener.current = null;
    // #177 Q17: when the question also asks for something we cannot answer yet, name it first; Open result shows the answer.
    const { missing } = partialAnswer(text, matchIntent(text));
    if (missing.length > 0) {
      const onOpen = () => {
        setPending(null);
        setOpenId(panelItemId);
      };
      return setPending({ kind: "partial", closest: closest(text, 4), partial: { title: drawn.title, widgetId: drawn.widgetId, missing, onOpen } });
    }
    setPending(null);
    setOpenId(panelItemId);
  };

  const send = (text: string) => {
    const now = new Date().toISOString();
    setMessages((prev) => [...prev, { id: `local_${seq.current + 1}_user`, role: "user", text, createdAt: now, claimIds: [], resultCards: [] }]);
    setValue("");
    void ask({ text }, text);
  };

  useEffect(() => {
    if (!firstQuestion || sentFirst.current) return;
    sentFirst.current = true;
    send(firstQuestion);
    // Sent once on mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Chips and follow-ups prefill the composer and never send. */
  const prefill = (question: string) => {
    setValue(question);
    if (mobile) close();
    boxRef.current?.focus();
  };
  const retry = () => {
    if (lastAsk.current) void ask(lastAsk.current.body, lastAsk.current.text);
  };

  const content = (back: ReactNode, titleId?: string) =>
    item ? (
      <ResultBody item={item} titleId={titleId} back={back} onAsk={prefill} />
    ) : pending ? (
      <div className="flex min-w-0 flex-col gap-4 p-4">
        {back}
        <AnswerState kind={pending.kind} closest={pending.closest} onAsk={prefill} onRetry={retry} partial={pending.partial} />
      </div>
    ) : null;
  const backButton = (label: string, extra = "") => (
    <Button type="button" variant="ghost" onClick={close} className={`-ml-2 w-fit self-start ${extra}`}>
      {label}
    </Button>
  );
  const busy = pending?.kind === "loading";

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
            onToggleCard={(panelItemId, el) => {
              if (openId === panelItemId) return close();
              opener.current = el;
              setPending(null);
              setOpenId(panelItemId);
            }}
          />
        </div>
        <div className="mx-auto w-full max-w-2xl px-4 pb-4">
          <Composer ref={boxRef} value={value} onChange={setValue} onSubmit={send} disabled={busy} />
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
