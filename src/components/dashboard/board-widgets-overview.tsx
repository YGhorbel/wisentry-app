"use client";

import Link from "next/link";
import { CITATION_DOMAINS, totalCitationCount } from "@/lib/dashboard/content";
import { CROSS_CHANNEL, SEO_SUMMARY as SAMPLE_SEO_SUMMARY } from "@/lib/dashboard/seo-data";
import { cn } from "@/lib/utils";
import { useBoardData, useLive } from "./board-data";
import { FitPanel, useSnap } from "./board-widgets-shared";
import { HeadlineCards } from "./chrome";
import { useDashFilters } from "./shell";
import { useVisibleCount, useWidgetFit } from "./widget-fit";

export function KpisWidget() {
  const { model, range } = useDashFilters();
  const { density, height } = useWidgetFit();
  const data = useSnap(range, model);
  const live = useBoardData() !== null;
  const src = useLive("sources");
  const seo = useLive("seo");
  // Live: real figures only, "—" for what has no data yet. Sample: the sample figures.
  const domains = live ? src?.domains ?? [] : CITATION_DOMAINS;
  const citationTotal = live ? (src ? domains.reduce((sum, d) => sum + d.count, 0) : null) : totalCitationCount();
  const gsc = live ? (seo?.coverage?.gsc ? seo.summary : null) : SAMPLE_SEO_SUMMARY;
  const brand = data.companies.find((c) => c.isBrand);
  const showLinks = height >= 280;
  const linkCols =
    density === "xs" ? "grid-cols-2" : "grid-cols-2 @min-[520px]/widget:grid-cols-4";

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 @min-[420px]/widget:gap-3">
      <div className="min-h-0 shrink">
        <HeadlineCards cards={data.cards} companies={data.companies} density={density} />
      </div>
      {showLinks ? (
        <div className={cn("grid min-h-0 min-w-0 flex-1 gap-2 content-start", linkCols)}>
          <KpiLink
            href="/dashboard/sources"
            label="Citation performance"
            value={citationTotal?.toLocaleString() ?? "—"}
            hint="Total citations across tracked answers"
            detail={`${domains.length} domains`}
            compact={density === "xs" || density === "sm"}
          />
          <KpiLink
            href="/dashboard/seo"
            label="Organic clicks"
            value={gsc?.clicks.toLocaleString() ?? "—"}
            hint={live ? "Search Console clicks in period" : "Sample Search Console clicks in period"}
            detail={gsc ? `${(gsc.clicksChange * 100).toFixed(0)}% vs prior` : "No Search Console data yet"}
            compact={density === "xs" || density === "sm"}
          />
          <KpiLink
            href="/dashboard/seo"
            label="Organic impressions"
            value={gsc?.impressions.toLocaleString() ?? "—"}
            hint={live ? "Search Console impressions" : "Sample Search Console impressions"}
            detail={gsc ? `CTR ${(gsc.ctr * 100).toFixed(1)}%` : "No Search Console data yet"}
            compact={density === "xs" || density === "sm"}
          />
          <KpiLink
            href="/dashboard/mentions"
            label="GEO performance"
            value={brand ? `${Math.round(brand.totals.visibility * 100)}%` : "—"}
            hint="Brand visibility in AI answers"
            detail={`SoV ${brand ? Math.round(brand.totals.share * 100) : "—"}%`}
            compact={density === "xs" || density === "sm"}
          />
        </div>
      ) : null}
    </div>
  );
}

export function CrossWidget() {
  const n = useVisibleCount(64, 8, 2);
  return (
    <FitPanel className="h-full">
      <div className="flex h-full min-h-0 flex-col gap-1.5">
        {(useLive("seo")?.crossChannel ?? CROSS_CHANNEL).slice(0, n).map((item) => (
          <div key={item.title} className="rounded-lg border border-border p-2">
            <h3 className="truncate text-sm font-semibold">{item.title}</h3>
            <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{item.detail}</p>
          </div>
        ))}
      </div>
    </FitPanel>
  );
}

export function EmergingWidget() {
  const items = [
    "New fan-out terms rising: “barrier repair”, “fragrance free vitamin c”.",
    "New citation domains this period: dermreview.example, allure.com roundups.",
    "Competitor Halo gained +4pt visibility on comparison prompts.",
    "High-impression SEO page /guides/dark-spots still under-cited in AI answers.",
  ];
  const n = useVisibleCount(40, 8, 3);

  return (
    <FitPanel className="h-full">
      <ul className="flex h-full min-h-0 flex-col gap-1.5 text-sm">
        {items.slice(0, n).map((text) => (
          <li key={text} className="line-clamp-2">
            {text}
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function KpiLink({
  href,
  label,
  value,
  hint,
  detail,
  compact = false,
}: {
  href: string;
  label: string;
  value: string;
  hint: string;
  detail: string;
  compact?: boolean;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "min-w-0 rounded-xl border border-border bg-card shadow-none transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        compact ? "p-2" : "p-3",
      )}
      title={hint}
    >
      <p className={cn("truncate font-semibold text-muted-foreground", compact ? "text-[10px]" : "text-xs")}>
        {label}
      </p>
      <p className={cn("mt-1 font-bold tracking-tight tabular-nums", compact ? "text-lg" : "text-2xl")}>{value}</p>
      <p className={cn("mt-1 truncate text-muted-foreground", compact ? "text-[10px]" : "text-xs")}>{detail}</p>
    </Link>
  );
}
