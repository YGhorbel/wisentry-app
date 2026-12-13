"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/shadcn/button";
import { Toaster } from "@/components/shadcn/sonner";
import type { FirstRunView } from "@/lib/first-run-view";
import { track } from "@/lib/track";
import { BriefPanel } from "./BriefPanel";
import { ChatThread, type Bubble } from "./ChatThread";
import { ChipRow } from "./ChipRow";
import { Composer } from "./Composer";
import { COPY } from "./copy";
import { NextStepCard } from "./NextStepCard";
import { OnboardingFrame } from "./OnboardingFrame";
import { SiteProgress } from "./SiteProgress";
import { stepState } from "./StepBar";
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
  // The first run's last view once the Brief is saved (from FirstRunStatus): drives the step bar and the sample-board link.
  const [runView, setRunView] = useState<FirstRunView | null>(null);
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
  // Both save the Brief ({continue:true}); "Looks right" is the confirm step's primary, Continue the describe step's way out.
  const onContinue = (text: string) => {
    track("continue_clicked");
    send({ text, body: { continue: true } });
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
  const step = stepState({
    consentPending: consentVersion !== null,
    finalized: panel.finalized,
    essentialsDone: panel.essentialsDone,
    hasReply: messages.some((m) => m.role === "assistant"),
    runView,
  });
  // One primary per state (O2): Send while describing, otherwise the next-step card holds it.
  const describing = step.current === "describe";

  return (
    <OnboardingFrame step={step} filled={panel.filled} total={panel.total} brief={panelNode} sheetOpen={sheetOpen} onSheetOpenChange={setSheetOpen}>
      <NextStepCard
        consentVersion={consentVersion}
        onConsentAccepted={retry}
        panel={panel}
        busy={busy}
        onConfirm={() => onContinue(COPY.confirmButton)}
        runView={runView}
        onRunView={setRunView}
      />
      <ChatThread messages={bubbles} busy={busy} />
      <SiteProgress steps={steps} />
      {consentVersion !== null ? null : error ? (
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
      <Composer ref={input} onSend={onSend} busy={busy} disabled={panel.finalized} variant={describing && consentVersion === null ? "primary" : "secondary"} />
      {describing ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button type="button" variant="outline" disabled={busy} onClick={() => onContinue(COPY.continue)} className="h-auto min-h-11 whitespace-normal px-4">{COPY.continue}</Button>
          <span className="text-(length:--app-font-caption) text-(--app-text-muted)">{COPY.continueHint}</span>
        </div>
      ) : null}
      <Toaster position="top-center" />
    </OnboardingFrame>
  );
}
