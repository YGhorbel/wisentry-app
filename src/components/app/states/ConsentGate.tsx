"use client";

import { useId, type ReactNode } from "react";
import { Button } from "@/components/shadcn/button";

type Props = {
  title: string;
  /** The consent text. */
  children: ReactNode;
  onAgree: () => void;
  /** Shows "Not now" when given. */
  onDecline?: () => void;
  busy?: boolean;
  /** A save failure, shown as an alert. */
  error?: string | null;
};

/** The consent text with "I agree" (primary) and "Not now": a region named by its h2. */
export function ConsentGate({ title, children, onAgree, onDecline, busy = false, error }: Props) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 max-w-full flex-col gap-4 rounded-(--app-radius-card) border border-(--app-divider) bg-(--app-surface) p-4 text-(--app-text) shadow-(--app-shadow-card)"
    >
      <h2 id={headingId} className="text-(length:--app-font-h2) font-semibold text-(--app-heading)">
        {title}
      </h2>
      <div className="min-w-0 break-words text-sm">{children}</div>
      {error ? (
        <p role="alert" className="text-sm text-(--app-text)">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="min-h-11" disabled={busy} aria-busy={busy || undefined} onClick={onAgree}>
          {busy ? "Saving..." : "I agree"}
        </Button>
        {onDecline && !busy ? (
          <Button type="button" variant="outline" className="min-h-11" onClick={onDecline}>
            Not now
          </Button>
        ) : null}
      </div>
    </section>
  );
}
