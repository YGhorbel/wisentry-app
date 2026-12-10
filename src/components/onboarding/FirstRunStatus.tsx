"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  FIRST_RUN_CLASSES, FIRST_RUN_STEP_NAMES, FirstRunClassRefusalSchema, FirstRunClassResultSchema, FirstRunViewSchema, packClassOf,
  type FirstRunPackClass, type FirstRunStep, type FirstRunView,
} from "@/lib/first-run-view";
import { Button, buttonVariants } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";
import { ChipRow } from "./ChipRow";
import { ConsentStep } from "./ConsentStep";
import { COPY } from "./copy";
import type { Chip } from "./types";

/** Poll pace and cap: a crawl can take a few minutes; after the cap the panel asks for a reload instead of polling on. */
export const FIRST_RUN_POLL_MS = 4000;
export const FIRST_RUN_MAX_POLLS = 60;

type State = { kind: "loading" } | { kind: "hidden" } | { kind: "unavailable" } | { kind: "view"; view: FirstRunView; capped: boolean };
type ClassPost = { class: FirstRunPackClass } | { retry: true };
/** Codes on which polling cannot change the answer: the panel waits for the founder instead. */
const waitsForFounder = (v: FirstRunView) => v.code === "no_class" || v.code === "class_set" || v.code === "consent_required";
const CONSENT_VIEW: FirstRunView = { status: "not_started", code: "consent_required" };
/** A view a retry did not move on: waiting for the founder, or a run that still reads failed (the retry button stays). */
const notMoved = (v: FirstRunView) => waitsForFounder(v) || v.status === "failed";

const stepText = (s: FirstRunStep | undefined) => {
  if (!s) return COPY.firstRun.working;
  return (s.code && COPY.firstRun.codes[s.code]) || COPY.firstRun.states[s.state];
};

// The Guide's class buttons (same ids and labels as agents/src/onboarding/chips.ts), in a fixed order.
const CLASS_CHIPS: Chip[] = FIRST_RUN_CLASSES.map((c) => ({ id: `class-${c}`, label: COPY.firstRun.packs[c], send: { action: "confirm_class", class: c } }));
const classOf = (c: Chip): FirstRunPackClass | null => ("action" in c.send && c.send.action === "confirm_class" ? c.send.class : null);

/**
 * The first run's status after the Brief is saved (A3). It reads GET /api/projects/first-run, polls while the run is
 * not started or running, and stops on done, failed, no_class (no class to run under), a 404 (first run not available here), an error or
 * the cap. Only fixed copy is shown: the body is checked against the strict schema, step codes and the pack's class map to COPY.
 * On no_class it shows the Guide's class buttons (A3 x C4): a pick posts {class} to /api/projects/first-run/class; a started run is
 * shown and polled again, a class change that waits for approval says so, and a refusal or an error shows a fixed line.
 * On class_set (the class is saved but the run did not start) it stops polling and shows one retry button, which posts {retry: true}
 * to the same route: the stored class is kept and no class change can be filed. A pick that lands on class_set switches to that button.
 * On consent_required (the terms are not accepted, or changed since) it stops polling and shows a button that opens the onboarding
 * consent step (A1, ConsentStep); once accepted it reads the status again. A pick or retry refused for consent (403 consent_required,
 * 409 not_allowed) switches to the same view, and a version on the 403 is the one the consent step accepts.
 * On failed (a step failed, or the run went stale) polling stops as before, and the same retry button posts {retry: true}: the agents
 * side claims the failed or stale run again under the stored class. That button says "Run it again" (#205); it is disabled while the
 * retry is saving and is not shown while the new run is in progress. A started run is shown and polled; a run still failed keeps the button.
 * B6 (#246): on done or failed the board link is the card's one primary; a class change links to the inbox; `onView` tells the
 * onboarding frame the last view (null while loading, hidden or unavailable), so its step bar and next-step card can follow.
 */
export function FirstRunStatus({ fetchFn, onView }: { fetchFn?: typeof fetch; onView?: (view: FirstRunView | null) => void }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  // Bumped after a confirm starts the run, so the polling effect starts again.
  const [round, setRound] = useState(0);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [changeRequested, setChangeRequested] = useState(false);
  // consent_required: the consent step is open; the version a 403 named ("" reads the current one from GET /api/consent).
  const [termsOpen, setTermsOpen] = useState(false);
  const [consentVersion, setConsentVersion] = useState("");
  const inFlight = useRef(false);
  const viewNow = state.kind === "view" ? state.view : null;
  useEffect(() => { onView?.(viewNow); }, [onView, viewNow]);

  const postClass = async (payload: ClassPost) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setNote(null);
    let line: string | null = COPY.firstRun.classRetry;
    try {
      const res = await (fetchFn ?? fetch)("/api/projects/first-run/class", {
        method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        const r = FirstRunClassResultSchema.safeParse(body);
        const out = r.success ? r.data : null;
        if (out?.outcome === "change_requested") { setChangeRequested(true); line = null; }
        else if (out && "view" in out && out.outcome !== "no_class" && !notMoved(out.view)) {
          setState({ kind: "view", view: out.view, capped: false });
          setRound((n) => n + 1);
          line = null;
        } else if (out && "view" in out && notMoved(out.view)) {
          // Still not started, or still failed: show the matching state (class buttons or the retry button); the retry line stays.
          setState({ kind: "view", view: out.view, capped: false });
        }
      } else if (res.status === 409 || res.status === 403) {
        const r = FirstRunClassRefusalSchema.safeParse(body);
        if (r.success && (r.data.error === "consent_required" || r.data.error === "not_allowed")) {
          // No consent: neither a pick nor a retry can start a run, so show the way to the terms instead of a line.
          setConsentVersion(r.data.version ?? "");
          setState({ kind: "view", view: CONSENT_VIEW, capped: false });
          line = null;
        } else if (r.success) line = COPY.firstRun.classRefusals[r.data.error];
      }
    } catch {
      // the retry line stays
    }
    inFlight.current = false;
    setNote(line);
    setSaving(false);
  };

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;
    const poll = async () => {
      polls += 1;
      let next: State;
      try {
        const res = await (fetchFn ?? fetch)("/api/projects/first-run", { method: "GET", cache: "no-store" });
        if (res.status === 404) next = { kind: "hidden" };
        else if (!res.ok) next = { kind: "unavailable" };
        else {
          const parsed = FirstRunViewSchema.safeParse(await res.json().catch(() => null));
          next = parsed.success ? { kind: "view", view: parsed.data, capped: false } : { kind: "unavailable" };
        }
      } catch {
        next = { kind: "unavailable" };
      }
      if (stopped) return;
      // no_class or class_set: the kick claimed nothing, so polling cannot change the answer.
      const working = next.kind === "view" && !waitsForFounder(next.view) && (next.view.status === "not_started" || next.view.status === "running");
      if (working && polls >= FIRST_RUN_MAX_POLLS) next = { ...(next as Extract<State, { kind: "view" }>), capped: true };
      setState(next);
      if (working && polls < FIRST_RUN_MAX_POLLS) timer = setTimeout(poll, FIRST_RUN_POLL_MS);
    };
    void poll();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [fetchFn, round]);

  if (state.kind === "hidden") return null;
  if (state.kind === "loading") return <p className="mt-2 text-muted-foreground">{COPY.firstRun.notStarted}</p>;
  if (state.kind === "unavailable") return <p className="mt-2 text-muted-foreground">{COPY.firstRun.unavailable}</p>;
  const { view, capped } = state;
  if (view.code === "consent_required") {
    return (
      <div className="mt-2 flex flex-col gap-2">
        <p className="font-medium text-foreground">{COPY.firstRun.consentRequired}</p>
        {termsOpen ? (
          <ConsentStep version={consentVersion} onAccepted={() => { setTermsOpen(false); setConsentVersion(""); setRound((n) => n + 1); }} />
        ) : (
          <div>
            <Button type="button" variant="outline" onClick={() => setTermsOpen(true)} className="h-auto min-h-11 whitespace-normal px-3 py-1.5">
              {COPY.firstRun.openTerms}
            </Button>
          </div>
        )}
      </div>
    );
  }
  if (view.code === "no_class") {
    return (
      <div className="mt-2 flex flex-col gap-2">
        <p className="font-medium text-foreground">{changeRequested ? COPY.firstRun.classChangeRequested : COPY.firstRun.noClass}</p>
        {changeRequested ? (
          <Link href="/studio/inbox" className="inline-flex min-h-11 items-center self-start text-sm font-medium text-(--app-link) underline underline-offset-2">
            {COPY.firstRun.inbox}
          </Link>
        ) : null}
        {changeRequested ? null : <ChipRow chips={CLASS_CHIPS} disabled={saving} onPick={(c) => { const cls = classOf(c); if (cls) void postClass({ class: cls }); }} />}
        <p role="status" className="text-muted-foreground empty:hidden">{note}</p>
      </div>
    );
  }
  if (view.code === "class_set") {
    return (
      <div className="mt-2 flex flex-col gap-2">
        <p className="font-medium text-foreground">{COPY.firstRun.classSet}</p>
        <div>
          <Button type="button" variant="outline" disabled={saving} onClick={() => void postClass({ retry: true })} className="h-auto min-h-11 whitespace-normal px-3 py-1.5">
            {COPY.firstRun.retryRun}
          </Button>
        </div>
        <p role="status" className="text-muted-foreground empty:hidden">{note}</p>
      </div>
    );
  }
  const headline = capped && view.status === "not_started" ? COPY.firstRun.slow : COPY.firstRun[view.status === "not_started" ? "notStarted" : view.status];
  return (
    <div className="mt-2 flex flex-col gap-2">
      <p className="font-medium text-foreground">{headline}</p>
      {view.packRef ? <p className="text-muted-foreground">{COPY.firstRun.pack(COPY.firstRun.packs[packClassOf(view.packRef)])}</p> : null}
      {view.status === "not_started" ? null : (
        <ul className="m-0 list-none p-0 text-muted-foreground">
          {FIRST_RUN_STEP_NAMES.map((name) => (
            <li key={name} data-step={name} className="flex flex-wrap gap-x-2">
              <span className="text-foreground">{COPY.firstRun.steps[name]}</span>
              <span>{view.steps?.[name] || view.status === "running" ? stepText(view.steps?.[name]) : COPY.firstRun.states.failed}</span>
            </li>
          ))}
        </ul>
      )}
      {view.status === "failed" ? (
        <>
          <div>
            <Button type="button" variant="outline" disabled={saving} aria-busy={saving || undefined} onClick={() => void postClass({ retry: true })} className="h-auto min-h-11 whitespace-normal px-3 py-1.5">
              {COPY.firstRun.runAgain}
            </Button>
          </div>
          <p role="status" className="text-muted-foreground empty:hidden">{note}</p>
        </>
      ) : null}
      {view.status === "done" || view.status === "failed" ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Link href="/dashboard" data-slot="button" className={cn(buttonVariants(), "h-auto min-h-11 px-5 text-base")}>
            {COPY.firstRun.board}
          </Link>
          {view.status === "failed" ? (
            <Link href="/studio" className="inline-flex min-h-11 items-center text-sm font-medium text-(--app-link) underline underline-offset-2">
              {COPY.firstRun.askStudio}
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
