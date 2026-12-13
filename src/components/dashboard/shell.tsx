"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { AppShell } from "@/components/app/shell/AppShell";
import { type ModelFilter, type RangeDays } from "@/lib/dashboard/data";
import "./dashboard.css";

type Filters = {
  model: ModelFilter;
  range: RangeDays;
  setModel: (model: ModelFilter) => void;
  setRange: (range: RangeDays) => void;
};

const FiltersContext = createContext<Filters | null>(null);

export function useDashFilters() {
  const value = useContext(FiltersContext);
  if (!value) throw new Error("useDashFilters must be used inside the dashboard");
  return value;
}

/** Until projects are live, the live board has no project name to show (issue #246, B4 open item). */
const LIVE_PROJECT_NAME = "[PLACEHOLDER: project name]";

/**
 * My board inside the shared AppShell (issue #246 B4). This file keeps the model and range filters, which live in the URL,
 * and the board's padded content column. `sample` (default true) shows the Sample data badge; the layout passes false only
 * when the board reads live data (A2).
 */
export function DashboardShell({
  children,
  sample = true,
  inboxBadge,
  account,
  setupBanner,
}: {
  children: ReactNode;
  sample?: boolean;
  inboxBadge?: ReactNode;
  account?: ReactNode;
  setupBanner?: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const search = useSearchParams();

  const model = (search.get("model") ?? "all") as ModelFilter;
  const rangeParam = Number(search.get("range"));
  const range: RangeDays = rangeParam === 7 || rangeParam === 90 ? rangeParam : 30;

  const filters = useMemo<Filters>(() => {
    const write = (key: string, value: string | null) => {
      const next = new URLSearchParams(search.toString());
      if (value == null) next.delete(key);
      else next.set(key, value);
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    };
    return {
      model,
      range,
      setModel: (next) => write("model", next === "all" ? null : next),
      setRange: (next) => write("range", next === 30 ? null : String(next)),
    };
  }, [model, pathname, range, router, search]);

  return (
    <FiltersContext.Provider value={filters}>
      <AppShell
        className="dash"
        dataMode={sample ? { mode: "sample" } : { mode: "live" }}
        projectName={sample ? "Sample" : LIVE_PROJECT_NAME}
        inboxBadge={inboxBadge}
        account={account}
        setupBanner={setupBanner}
      >
        <div className="@container/main flex min-w-0 flex-1 flex-col gap-2">
          <div className="mx-auto flex w-full min-w-0 max-w-[1600px] flex-1 flex-col gap-4 p-4 md:gap-6 md:p-6">{children}</div>
        </div>
      </AppShell>
    </FiltersContext.Provider>
  );
}
