"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/shadcn/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/shadcn/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { SAMPLE_RUNS, type PlaygroundMessage, type PlaygroundView as Playground } from "@/lib/studio";
import { ChatThread } from "./ChatThread";
import { Composer } from "./Composer";
import { ResultBody, ResultPanel } from "./ResultPanel";

const SAMPLE_REPLY = "[SAMPLE] Playground replies are not connected yet.";

/** Playground page body. No agent is connected (ST4), so a send adds the user line and a fixed sample reply, with no network call. */
export function PlaygroundView({ playground }: { playground: Playground & { sample?: boolean } }) {
  const [messages, setMessages] = useState<PlaygroundMessage[]>(playground.messages);
  const [value, setValue] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const returnFocus = useRef(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const mobile = useIsMobile();
  const item = playground.panelItems.find((p) => p.id === openId) ?? null;
  // No run record is linked to a message yet (ST4): the sample playground shows one illustrative footer.
  const lastAgent = playground.messages.filter((m) => m.role === "agent").at(-1);
  const sampleRuns = playground.sample && lastAgent ? { [lastAgent.id]: SAMPLE_RUNS.rows[1]! } : undefined;

  useEffect(() => {
    if (item && !mobile) panelRef.current?.focus();
  }, [item, mobile]);

  useEffect(() => {
    if (returnFocus.current && !item) {
      returnFocus.current = false;
      opener.current?.focus();
    }
  }, [item]);

  const close = () => {
    setOpenId(null);
    returnFocus.current = true;
  };

  const send = (text: string) => {
    const now = new Date().toISOString();
    const n = messages.length;
    setMessages([
      ...messages,
      { id: `local_${n}_user`, role: "user", text, createdAt: now, claimIds: [], resultCards: [] },
      { id: `local_${n}_agent`, role: "agent", text: SAMPLE_REPLY, createdAt: now, claimIds: [], resultCards: [] },
    ]);
    setValue("");
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col">
        <h1 className="px-4 pt-2 text-2xl break-words sm:text-3xl">{playground.title}</h1>
        <div className="mx-auto min-h-0 w-full max-w-2xl flex-1 overflow-y-auto">
          <ChatThread
            messages={messages}
            openPanelItemId={openId}
            runs={sampleRuns}
            onToggleCard={(panelItemId, el) => {
              if (openId === panelItemId) return close();
              opener.current = el;
              setOpenId(panelItemId);
            }}
          />
        </div>
        <div className="mx-auto w-full max-w-2xl px-4 pb-4">
          <Composer value={value} onChange={setValue} onSubmit={send} />
        </div>
      </section>
      {item && !mobile ? <ResultPanel ref={panelRef} item={item} onClose={close} /> : null}
      <Sheet open={Boolean(item) && mobile} onOpenChange={(open) => (open ? null : close())}>
        <SheetContent side="right" showCloseButton={false} className="data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-none" aria-label="Result">
          <SheetTitle className="sr-only">Result</SheetTitle>
          <SheetDescription className="sr-only">Opened result from the chat</SheetDescription>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {item ? (
              <ResultBody
                item={item}
                back={
                  <Button type="button" variant="ghost" onClick={close} className="-ml-2 min-h-11 w-fit self-start">
                    Back to chat
                  </Button>
                }
              />
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
