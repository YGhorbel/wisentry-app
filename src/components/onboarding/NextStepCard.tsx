"use client";

import Link from "next/link";
import { useId } from "react";
import type { FirstRunView } from "@/lib/first-run-view";
import { Button, buttonVariants } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";
import { ConsentStep } from "./ConsentStep";
import { COPY } from "./copy";
import { FirstRunStatus } from "./FirstRunStatus";
import type { PanelState } from "./types";

const CARD = "flex min-w-0 max-w-full flex-col gap-3 rounded-(--app-radius-card) border border-(--app-divider) bg-(--app-surface) p-4 text-(--app-text) shadow-(--app-shadow-card)";
const TITLE = "m-0 text-(length:--app-font-h2) font-semibold text-(--app-heading)";

/** The run is working and no founder action is due: the sample board is worth a look meanwhile. */
const running = (v: FirstRunView | null) =>
  v !== null && (v.status === "running" || v.status === "not_started") && v.code !== "consent_required" && v.code !== "no_class" && v.code !== "class_set";

type Props = {
  /** The Guide refused the turn until the terms are accepted (null otherwise; "" reads the current version). */
  consentVersion: string | null;
  onConsentAccepted: () => void;
  panel: PanelState;
  busy: boolean;
  onConfirm: () => void;
  runView: FirstRunView | null;
  onRunView: (view: FirstRunView | null) => void;
};

/**
 * The one next step, at the top of the chat column (issue #246, O1): never only in the Brief sheet or aside.
 * Terms first when the Guide asks for them, then the saved Brief with the first run's status, then "Looks right" once
 * the essentials are in. Nothing while the founder is still describing: the composer is that state's step.
 */
export function NextStepCard({ consentVersion, onConsentAccepted, panel, busy, onConfirm, runView, onRunView }: Props) {
  const id = useId();
  if (consentVersion !== null) return <ConsentStep version={consentVersion} onAccepted={onConsentAccepted} />;
  if (panel.finalized) {
    return (
      <section aria-labelledby={id} className={CARD}>
        <h2 id={id} className={TITLE}>{COPY.doneTitle}</h2>
        <div role="status" className="text-(length:--app-font-dense)">
          <p className="m-0 text-(--app-text-muted)">{COPY.doneBody(panel.version)}</p>
          <FirstRunStatus onView={onRunView} />
        </div>
        {running(runView) ? (
          <Link href="/dashboard" data-slot="button" className={cn(buttonVariants(), "h-auto min-h-11 self-start whitespace-normal px-4")}>
            {COPY.sampleBoard}
          </Link>
        ) : null}
      </section>
    );
  }
  if (!panel.essentialsDone) return null;
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className={TITLE}>{COPY.confirmTitle}</h2>
      <p className="m-0 text-(length:--app-font-dense) text-(--app-text-muted)">{COPY.confirmBody}</p>
      <Button type="button" disabled={busy} onClick={onConfirm} className="h-auto min-h-11 self-start px-5 text-base">
        {COPY.confirmButton}
      </Button>
    </section>
  );
}
