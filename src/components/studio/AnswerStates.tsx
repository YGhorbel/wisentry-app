"use client";

import { CircleDashedIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useState, type ReactNode } from "react";
import { EmptyState, ErrorState } from "@/components/app/states";
import { Button } from "@/components/shadcn/button";
import { WIDGET_REGISTRY, type WidgetId } from "@/lib/dashboard/widget-registry";
import { SECTIONS } from "@/lib/dashboard/sections";
import { CLASS_LABELS } from "@/lib/studio/classes";
import { ASK_PROMPTS } from "@/lib/studio/sample";
import type { NotYetTopic } from "@/lib/studio/partial";
import { isShowable } from "@/lib/studio/showable";
import type { VisualisePart } from "@/lib/studio/types";
import { useClassView } from "./class-view";

/** "2 of 3 claims verified". Muted, neutral, never red. Renders nothing when everything is verified. */
export function PartialEvidenceLine({ verified, total }: { verified: number; total: number }) {
  if (total <= 0 || verified >= total) return null;
  return (
    <p className="mt-2 flex items-center gap-1.5 text-xs text-(--app-text-muted)">
      <CircleDashedIcon aria-hidden className="size-3.5 shrink-0" />
      <span>
        {verified} of {total} {total === 1 ? "claim" : "claims"} verified
      </span>
    </p>
  );
}

/** A sentence with no supporting quote: dashed underline, and a "No quote yet" note on press. */
export function UnverifiedClaim({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const noteId = useId();
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={noteId}
        onClick={() => setOpen((v) => !v)}
        className="cursor-pointer break-words bg-transparent p-0 text-left underline decoration-dashed decoration-(--app-text-muted) underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--app-focus)"
      >
        {children}
      </button>
      <span id={noteId} hidden={!open} className="ml-2 text-xs text-(--app-text-muted)">
        {open ? "No quote yet" : null}
      </span>
    </>
  );
}

/** "Browse groups": the widget library on the closest widget's group. No closest widget sends an empty group, which opens the tiles. */
export function browseGroupsHref(closest: readonly WidgetId[]): string {
  const first = closest[0];
  return `/dashboard?group=${first ? WIDGET_REGISTRY[first].group : ""}`;
}

/** Where a widget the Studio cannot show lives in the dashboard. */
export function dashboardHref(id: WidgetId): string {
  const cat = WIDGET_REGISTRY[id].category;
  return cat === "overview" ? "/dashboard" : SECTIONS[cat].href;
}

const chipClass = "h-11 shrink-0 cursor-pointer rounded-full border-(--app-divider) bg-white px-4 text-(--app-text) hover:bg-(--app-sidebar) sm:h-9";

/**
 * One suggested widget (#159 section 5). A showable widget is a chip that prefills our own fixed question; any other widget is a link
 * to its dashboard page labelled "Opens in dashboard", so the Studio never offers something it cannot draw.
 */
export function Suggestion({ id, onAsk }: { id: WidgetId; onAsk: (question: string) => void }) {
  const title = WIDGET_REGISTRY[id].title;
  if (isShowable(id)) {
    return (
      <Button type="button" variant="outline" className={chipClass} onClick={() => onAsk(ASK_PROMPTS[id])}>
        {title}
      </Button>
    );
  }
  return (
    <Link href={dashboardHref(id)} className="inline-flex min-h-11 items-center gap-1 break-words text-sm text-link underline underline-offset-4 sm:min-h-8">
      {title} <span className="text-(--app-text-muted)">(Opens in dashboard)</span>
    </Link>
  );
}

export function Suggestions({ ids, onAsk, label }: { ids: readonly WidgetId[]; onAsk: (q: string) => void; label: string }) {
  if (ids.length === 0) return null;
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-wrap items-center gap-2">
      {ids.map((id) => (
        <Suggestion key={id} id={id} onAsk={onAsk} />
      ))}
    </div>
  );
}

/** Every panel state other than a drawn widget (#159 section 5, #158 D8.5). `not_in_class`: the project's class hides it (C5). */
export type AnswerKind =
  | "loading" | "cant_answer" | "bad_input" | "no_brand" | "no_runs" | "no_data" | "error" | "rate_limited" | "undrawable" | "partial"
  | "not_in_class" | "stopped";

/** The state for a part that is not a drawable `ok`. unknown and unsupported widgets read as "can't answer". */
export function answerKindFor(output: VisualisePart["output"]): AnswerKind {
  if (output.status === "ok") return "undrawable";
  if (output.status === "empty") return output.reason;
  if (output.code === "unknown_widget" || output.code === "unsupported_widget") return "cant_answer";
  if (output.code === "not_in_class") return "not_in_class";
  if (output.code === "bad_input" || output.code === "rate_limited") return output.code;
  return "error";
}

const RETRY_WAIT_MS = 60_000;

type StateProps = {
  kind: AnswerKind;
  /** The closest widgets to the question, from `closest()`. */
  closest: readonly WidgetId[];
  onAsk: (question: string) => void;
  onRetry?: () => void;
  /** The `partial` kind only: the drawn result and the named parts `partialAnswer()` could not answer (#177 Q17). */
  partial?: PartialProps;
};

export type PartialProps = { title: string; widgetId: WidgetId; missing: readonly NotYetTopic[]; onOpen: () => void };

/** "Answer what it can and name what it cannot": the answered result to open, each missing part by name, then other questions. */
function PartialState({ title, widgetId, missing, onOpen, closest, onAsk }: PartialProps & Pick<StateProps, "closest" | "onAsk">) {
  const more = closest.filter((id) => id !== widgetId).slice(0, 3);
  return (
    <div role="status" className="flex min-w-0 flex-col gap-3 text-sm text-(--app-text)">
      <p>I can answer part of this.</p>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <p className="min-w-0 break-words font-medium">{title}</p>
        <Button type="button" variant="outline" onClick={onOpen} className="min-h-11 w-fit sm:min-h-8">
          Open result
        </Button>
      </div>
      <ul aria-label="Not answered yet" className="flex min-w-0 list-disc flex-col gap-1 pl-5">
        {missing.map((m) => (
          <li key={m.id} className="break-words">
            <span className="font-medium">{m.name}</span>: <span className="text-(--app-text-muted)">{m.note}</span>
          </li>
        ))}
      </ul>
      {more.length > 0 ? (
        <>
          <p>You can also ask</p>
          <Suggestions ids={more} onAsk={onAsk} label="You can also ask" />
        </>
      ) : null}
    </div>
  );
}

function RateLimited({ onRetry }: { onRetry?: () => void }) {
  const [waiting, setWaiting] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setWaiting(false), RETRY_WAIT_MS);
    return () => clearTimeout(t);
  }, []);
  return <ErrorState message="Too many requests. Try again in a minute." onRetry={onRetry} retryDisabled={waiting} />;
}

/** Copy is fixed and plain, with a next step. Errors are alerts; empty and can't-answer states are statuses. */
export function AnswerState({ kind, closest, onAsk, onRetry, partial }: StateProps) {
  const view = useClassView();
  const box = "flex min-w-0 flex-col gap-3 text-sm text-(--app-text)";
  const action = "inline-flex min-h-11 w-fit items-center text-link underline underline-offset-4 sm:min-h-8";
  if (kind === "loading") {
    return (
      <div aria-busy="true" className={box}>
        <div aria-hidden className="h-40 w-full rounded-xl bg-(--app-sidebar)" />
        <p role="status">Building your chart...</p>
      </div>
    );
  }
  if (kind === "rate_limited") return <RateLimited onRetry={onRetry} />;
  if (kind === "partial" && partial) return <PartialState {...partial} closest={closest} onAsk={onAsk} />;
  if (kind === "error") {
    return <ErrorState message="Could not load this right now. Nothing was changed." onRetry={onRetry} />;
  }
  const status = (text: string, extra?: ReactNode) => (
    <EmptyState variant="plain" title={text}>
      {extra}
    </EmptyState>
  );
  const chips = <Suggestions ids={closest.slice(0, 3)} onAsk={onAsk} label="Closest questions" />;
  switch (kind) {
    case "no_brand":
      return status("Add your brand first, then ask again.", <Link href="/dashboard/settings/brand" className={action}>Add brand</Link>);
    case "no_runs":
      return status("No answers collected yet. The first run fills this in.", <Link href="/studio/runs" className={action}>See runs</Link>);
    case "no_data":
      return status("Nothing to chart for this yet.", chips);
    case "bad_input":
      return status("I could not read that question. Try one of these.", chips);
    case "undrawable":
      return status("This result cannot be drawn yet.");
    case "stopped":
      return status("Stopped. Nothing was checked.");
    case "not_in_class": {
      const label = view?.class ? ` (${CLASS_LABELS[view.class]})` : "";
      return status(
        `This view is not part of your project's class${label}. These are the closest:`,
        <>
          {chips}
          <Link href="/studio/settings" className={action}>Business class settings</Link>
        </>,
      );
    }
    default:
      return status(
        "I can't answer that yet. These are the closest:",
        <>
          {chips}
          <Link href={browseGroupsHref(closest)} className={action}>Browse groups</Link>
        </>,
      );
  }
}
