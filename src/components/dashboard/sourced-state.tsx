"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleAlertIcon, ClockIcon, RadioIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/shadcn/badge";
import { Button, buttonVariants } from "@/components/shadcn/button";
import { NoEvidenceCard } from "@/components/studio/AnswerStates";
import { SampleBadge } from "@/components/studio/SampleBadge";
import type { Sourced } from "@/lib/dashboard/source/types";
import { StateSkeleton } from "./state-skeleton";

type EmptyReason = "no_brand" | "no_runs" | "no_data";
type EmptyAction = { label: string; href: string };

const EMPTY: Record<EmptyReason, { title: string; hint: string; action: EmptyAction }> = {
  no_brand: {
    title: "No brand set up yet",
    hint: "Add your brand so this list knows what to look for.",
    action: { label: "Set up your brand", href: "/dashboard/settings/brand" },
  },
  no_runs: {
    title: "No runs yet",
    hint: "This list fills in after the first check has run.",
    action: { label: "Review your prompts", href: "/dashboard/settings/prompts" },
  },
  no_data: {
    title: "No data yet",
    hint: "Nothing has been found for this list so far.",
    action: { label: "Back to your board", href: "/dashboard" },
  },
};

function formatAsOf(asOf: string): string | null {
  const d = new Date(asOf);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** "Live, updated 10 Nov 2026". Neutral tokens, text plus icon. */
export function LiveBadge({ asOf }: { asOf: string }) {
  const date = formatAsOf(asOf);
  return (
    <Badge variant="outline" className="border-[#d9e6fa] bg-white text-[#4a5878]">
      <RadioIcon aria-hidden className="size-3" />
      {date ? `Live, updated ${date}` : "Live"}
    </Badge>
  );
}

/** Server-rendered sections cannot pass a callback, so Retry re-requests the route (router.refresh). */
function RefreshRetryButton() {
  const router = useRouter();
  return <RetryButton onClick={() => router.refresh()} />;
}

function RetryButton({ onClick }: { onClick: () => void }) {
  return (
    <Button type="button" variant="outline" className="min-h-11" onClick={onClick}>
      Retry
    </Button>
  );
}

function ErrorState({ code, onRetry }: { code: "unavailable" | "rate_limited" | "bad_data"; onRetry?: () => void }) {
  const limited = code === "rate_limited";
  const Icon = limited ? ClockIcon : CircleAlertIcon;
  const title = limited
    ? "Try again in a minute"
    : code === "bad_data"
      ? "This data could not be read"
      : "This list is unavailable right now";
  return (
    <div
      role="status"
      className="flex min-w-0 max-w-full flex-col gap-3 rounded-xl border border-[#d9e6fa] bg-[#f8fbff] p-4 text-sm text-[#1b2540]"
    >
      <div className="flex items-start gap-2">
        <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-[#4a5878]" />
        <p className="min-w-0 break-words font-medium">{title}</p>
      </div>
      {!limited ? (
        <div>
          {onRetry ? <RetryButton onClick={onRetry} /> : <RefreshRetryButton />}
        </div>
      ) : null}
    </div>
  );
}

type Props<T> = {
  /** `undefined` means still loading. */
  value: Sourced<T> | undefined;
  children: (data: T) => ReactNode;
  onRetry?: () => void;
  /** Override the single action shown for an empty reason. */
  emptyActions?: Partial<Record<EmptyReason, EmptyAction>>;
  /** Override the title and hint shown for an empty reason. */
  emptyTitles?: Partial<Record<EmptyReason, { title: string; hint: string }>>;
};

/** One wrapper for every list or widget: loading, empty, error, or data plus a SAMPLE or Live badge. */
export function SourcedState<T>({ value, children, onRetry, emptyActions, emptyTitles }: Props<T>) {
  if (!value) return <StateSkeleton />;
  if (value.status === "error") return <ErrorState code={value.code} onRetry={onRetry} />;
  if (value.status === "empty") {
    const e = { ...EMPTY[value.reason], ...emptyTitles?.[value.reason] };
    const action = emptyActions?.[value.reason] ?? e.action;
    return (
      <div className="min-w-0 max-w-full">
        <NoEvidenceCard title={e.title} hint={e.hint} />
        <Link href={action.href} className={buttonVariants({ variant: "outline", className: "mt-3 min-h-11" })}>
          {action.label}
        </Link>
      </div>
    );
  }
  return (
    <div className="min-w-0 max-w-full">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {value.isSample ? (
          <>
            <SampleBadge />
            <span className="sr-only">SAMPLE</span>
          </>
        ) : (
          <LiveBadge asOf={value.asOf} />
        )}
      </div>
      {children(value.data)}
    </div>
  );
}
