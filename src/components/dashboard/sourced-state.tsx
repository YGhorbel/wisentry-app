"use client";

import { useRouter } from "next/navigation";
import { ClockIcon, SearchXIcon } from "lucide-react";
import type { ReactNode } from "react";
import { DataModeBadge, EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import type { Sourced } from "@/lib/dashboard/source/types";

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

/** Server-rendered sections cannot pass a callback, so "Try again" re-requests the route (router.refresh). */
function RefreshErrorState({ message }: { message: string }) {
  const router = useRouter();
  return <ErrorState message={message} onRetry={() => router.refresh()} />;
}

function SourcedError({ code, onRetry }: { code: "unavailable" | "rate_limited" | "bad_data"; onRetry?: () => void }) {
  if (code === "rate_limited") return <ErrorState message="Try again in a minute" icon={<ClockIcon aria-hidden />} />;
  const message = code === "bad_data" ? "This data could not be read" : "This list is unavailable right now";
  return onRetry ? <ErrorState message={message} onRetry={onRetry} /> : <RefreshErrorState message={message} />;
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
  if (!value) return <LoadingState />;
  if (value.status === "error") return <SourcedError code={value.code} onRetry={onRetry} />;
  if (value.status === "empty") {
    const e = { ...EMPTY[value.reason], ...emptyTitles?.[value.reason] };
    const action = emptyActions?.[value.reason] ?? e.action;
    return <EmptyState title={e.title} hint={e.hint} icon={<SearchXIcon aria-hidden />} action={action} />;
  }
  return (
    <div className="min-w-0 max-w-full">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {value.isSample ? (
          <>
            <DataModeBadge mode="sample" />
            <span className="sr-only">SAMPLE</span>
          </>
        ) : (
          <DataModeBadge mode="live" asOf={value.asOf} />
        )}
      </div>
      {children(value.data)}
    </div>
  );
}
