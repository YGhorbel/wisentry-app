"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/shadcn/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/shadcn/sheet";
import { Toaster } from "@/components/shadcn/sonner";
import { track } from "@/lib/track";
import { BriefPanel } from "./BriefPanel";
import { ChatThread, type Bubble } from "./ChatThread";
import { ChipRow } from "./ChipRow";
import { Composer } from "./Composer";
import { COPY } from "./copy";
import { SiteProgress } from "./SiteProgress";
import { ConsentStep } from "./ConsentStep";
import { consentRequired, parseChips, parseHistory, parsePanel, parseSteps, type Chip, type PanelState, type SiteStep } from "./types";

const EMPTY: PanelState = { fields: [], filled: 0, total: 6, essentialsDone: false, version: 0, finalized: false };
const URL_LIKE = /\bhttps?:\/\/\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/\S*)?/i;
type Sent = { text: string; body: Record<string, unknown> };

const textOf = (m: UIMessage) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");

export function OnboardingShell() {
  const [panel, setPanel] = useState<PanelState>(EMPTY);
  const [chips, setChips] = useState<Chip[]>([]);
  const [steps, setSteps] = useState<SiteStep[]>([]);
  const [sheetOpen, setSheetOpen] = useState(false);
  // No model answered the last turn (data-guide-busy): the thread says so and a retry is offered. Cleared by the next send.
  const [aiBusy, setAiBusy] = useState(false);
  const lastSent = useRef<Sent | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const urlTracked = useRef(false);

  // The caller chooses the request body (message, chip payload or continue); the sent text is only the bubble. Nothing else is posted.
  const transport = useMemo(
    () => new DefaultChatTransport({ api: "/api/onboarding/turn", prepareSendMessagesRequest: ({ body }) => ({ body: body ?? {} }) }),
    [],
  );
  const { messages, sendMessage, setMessages, status, error } = useChat({
    transport,
    onData: (part) => {
      if (part.type === "data-brief") { const p = parsePanel(part.data); if (p) setPanel(p); }
      else if (part.type === "data-chips") setChips(parseChips(part.data));
      else if (part.type === "data-site-progress") setSteps(parseSteps(part.data));
      else if (part.type === "data-onboarding-done") track("first_report_started");
      else if (part.type === "data-guide-busy") setAiBusy(true);
    },
    onFinish: () => setSteps([]),
    onError: () => setSteps([]),
  });
  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    track("onboarding_started");
    const ctrl = new AbortController();
    fetch("/api/onboarding/state", { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((s: { panel?: unknown; messages?: unknown; chips?: unknown } | null) => {
        if (!s) return;
        const p = parsePanel(s.panel);
        if (p) setPanel(p);
        setChips(parseChips(s.chips));
        const prior = parseHistory(s.messages);
        if (prior.length) setMessages((cur) => (cur.length ? cur : prior.map((m, i) => ({ id: `resume-${i}`, role: m.role, parts: [{ type: "text" as const, text: m.text }] }))));
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [setMessages]);

  const send = useCallback((s: Sent) => {
    lastSent.current = s;
    setChips([]);
    setAiBusy(false);
    void sendMessage({ text: s.text }, { body: s.body });
  }, [sendMessage]);

  const onSend = (text: string) => {
    if (!urlTracked.current && URL_LIKE.test(text)) { urlTracked.current = true; track("url_submitted"); }
    send({ text, body: { message: text } });
  };
  const onChip = (c: Chip) => {
    if ("action" in c.send && c.send.action === "confirm_site") track("brief_confirmed");
    if ("continue" in c.send) track("continue_clicked");
    send({ text: c.label, body: { ...c.send } });
    input.current?.focus();
  };
  const onContinue = () => {
    track("continue_clicked");
    send({ text: COPY.continue, body: { continue: true } });
    input.current?.focus();
  };

  const onEdit = useCallback(async (field: string, value: string | string[]) => {
    try {
      const r = await fetch("/api/onboarding/edit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ edit: { field, value } }) });
      const p = r.ok ? parsePanel(((await r.json()) as { panel?: unknown }).panel) : null;
      if (!p) throw new Error("edit failed");
      setPanel(p);
      return true;
    } catch {
      toast.error(COPY.saveFailed);
      return false;
    }
  }, []);

  const bubbles: Bubble[] = messages.map((m) => ({ id: m.id, role: m.role === "user" ? ("user" as const) : ("assistant" as const), text: textOf(m) })).filter((b) => b.text);
  const retry = () => {
    if (!lastSent.current) return;
    // The failed turn already put the founder's bubble on screen; drop it so the resend does not show it twice.
    setMessages((cur) => { const i = cur.map((m) => m.role).lastIndexOf("user"); return i >= 0 ? cur.slice(0, i) : cur; });
    send(lastSent.current);
  };
  // A new founder's first turn is refused until they accept the terms: show the consent step instead of the generic error, then resend that turn.
  const consentVersion = consentRequired(error);
  const panelNode = <BriefPanel panel={panel} onEdit={onEdit} />;

  return (
    <div className="mx-auto flex h-dvh w-full max-w-6xl min-w-0 flex-col px-4 pt-4 pb-3 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-8">
      <section aria-label="Conversation with the Guide" className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="m-0 font-display text-2xl font-semibold text-foreground">{COPY.title}</h1>
            <p className="m-0 mt-1 text-sm text-muted-foreground">{COPY.intro}</p>
          </div>
          <div className="lg:hidden">
            <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
              <SheetTrigger render={<Button type="button" variant="outline" className="h-11 shrink-0 px-3" />}>{COPY.briefButton(panel.filled)}</SheetTrigger>
              <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto p-4">
                <SheetHeader className="p-0">
                  <SheetTitle className="sr-only">{COPY.panelTitle}</SheetTitle>
                  <SheetDescription className="sr-only">{COPY.panelHint}</SheetDescription>
                </SheetHeader>
                {panelNode}
              </SheetContent>
            </Sheet>
          </div>
        </header>
        <ChatThread messages={bubbles} busy={busy} />
        <SiteProgress steps={steps} />
        {consentVersion !== null ? <ConsentStep version={consentVersion} onAccepted={retry} /> : error ? (
          <div role="alert" className="flex items-center gap-3 text-sm text-danger">
            <span>{COPY.error}</span>
            <Button type="button" variant="outline" size="sm" onClick={retry}>{COPY.retry}</Button>
          </div>
        ) : aiBusy ? (
          <div role="status" className="flex items-center gap-3 text-sm text-muted-foreground">
            <span>{COPY.aiBusy}</span>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={retry}>{COPY.retry}</Button>
          </div>
        ) : null}
        <ChipRow chips={chips} disabled={busy} onPick={onChip} />
        <Composer ref={input} onSend={onSend} busy={busy} disabled={panel.finalized} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button type="button" variant="default" disabled={busy} onClick={onContinue} className="h-11 px-5 text-base">{COPY.continue}</Button>
          <span className="text-xs text-muted-foreground">{COPY.continueHint}</span>
        </div>
      </section>
      <aside aria-label="Your Brief" className="hidden min-h-0 min-w-0 overflow-y-auto rounded-2xl border border-line bg-card p-4 lg:block">{panelNode}</aside>
      <Toaster position="top-center" />
    </div>
  );
}
