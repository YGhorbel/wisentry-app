"use client";

import type { ReactNode } from "react";
import { snapshot, type ModelFilter, type RangeDays } from "@/lib/dashboard/data";
import { useLive } from "./board-data";
import { Panel } from "./chrome";

/** Shell already shows the widget title — only extras (filters/links) here. Always compact so board cells never scroll. */
export function FitPanel({
  extra,
  children,
  className,
}: {
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Panel extra={extra} className={className} compact>
      {children}
    </Panel>
  );
}

/** The live Mentions snapshot (computed on the server for this range and model), or the sample one. */
export function useSnap(range: RangeDays, model: ModelFilter) {
  return useLive("mentions")?.snapshot ?? snapshot(range, model);
}
