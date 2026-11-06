"use client";

import { Check, Circle } from "lucide-react";
import { COPY } from "./copy";
import type { SiteStep } from "./types";

export function SiteProgress({ steps }: { steps: SiteStep[] }) {
  if (steps.length === 0) return null;
  return (
    <div role="status" aria-live="polite" aria-atomic="false" aria-label={COPY.siteTitle} className="rounded-xl border border-line bg-mist p-3">
      <p className="m-0 mb-1.5 text-sm font-semibold text-foreground">{COPY.siteTitle}</p>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
        {steps.map((s) => (
          <li key={s.label} className="flex items-center gap-2 text-foreground">
            {s.state === "done" ? <Check aria-hidden="true" className="size-4 text-success" /> : <Circle aria-hidden="true" className="size-4 text-muted-foreground" />}
            <span>{s.label}</span>
            <span className="sr-only">{s.state === "done" ? " (done)" : " (waiting)"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
