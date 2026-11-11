"use client";

import { IconAlertTriangle, IconChevronDown, IconExternalLink, IconInfoCircle, IconPlus, IconArrowDownRight } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, XAxis } from "recharts";
import { Badge } from "@/components/shadcn/badge";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/shadcn/chart";
import { Input } from "@/components/shadcn/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/shadcn/tooltip";
import {
  CITATION_CATEGORIES,
  CITATION_CATEGORY_META,
  CITATION_CONTENT_GAPS,
  CITATION_DOMAINS,
  CITATION_GOOGLE_SHOPPING,
  CITATION_PAGE_TYPE_META,
  CITATION_PAGE_TYPES,
  CITATION_SUBREDDITS,
  CITATION_URLS,
  CITATION_WHATS_CHANGED,
  citationCategoryTrend,
  citationPageTypeTrend,
  totalCitationCount,
  type CitationCategoryKey,
  type CitationPageTypeKey,
} from "@/lib/dashboard/content";
import { cn } from "@/lib/utils";
import { ChartFilters, FilterBar, PageHeader, Panel } from "./chrome";
import { useDashFilters } from "./shell";

type ChangeTab = "new_pages" | "dropped_pages" | "new_domains" | "dropped_domains";

const CHANGE_TABS: { key: ChangeTab; label: string }[] = [
  { key: "new_pages", label: "New Pages" },
  { key: "dropped_pages", label: "Dropped Pages" },
  { key: "new_domains", label: "New Domains" },
  { key: "dropped_domains", label: "Dropped Domains" },
];

export function CitationsView({
  embedded = false,
}: {
  embedded?: boolean;
  promptId?: string | null;
}) {
  const { range } = useDashFilters();
  const [domainCategory, setDomainCategory] = useState("all");
  const [domainQuery, setDomainQuery] = useState("");
  const [urlCategory, setUrlCategory] = useState("all");
  const [urlPageType, setUrlPageType] = useState("all");
  const [urlQuery, setUrlQuery] = useState("");
  const [changeTab, setChangeTab] = useState<ChangeTab>("new_pages");
  const [expandedSub, setExpandedSub] = useState<string | null>(null);
  const [shoppingFilter, setShoppingFilter] = useState<"all" | "brand" | "competitor">("all");

  const totalCitations = totalCitationCount();
  const brandShare = Math.round((CITATION_DOMAINS.find((item) => item.domain === "lumen.example")?.share ?? 0) * 100);
  const categorySeries = citationCategoryTrend(range);
  const pageTypeSeries = citationPageTypeTrend(range);

  const categoryConfig = useMemo(
    () =>
      Object.fromEntries(
        (Object.keys(CITATION_CATEGORY_META) as CitationCategoryKey[]).map((key) => [
          key,
          { label: CITATION_CATEGORY_META[key].label, color: CITATION_CATEGORY_META[key].color },
        ]),
      ) satisfies ChartConfig,
    [],
  );

  const pageTypeConfig = useMemo(
    () =>
      Object.fromEntries(
        CITATION_PAGE_TYPES.map((item) => [
          item.key,
          { label: CITATION_PAGE_TYPE_META[item.key].label, color: CITATION_PAGE_TYPE_META[item.key].color },
        ]),
      ) satisfies ChartConfig,
    [],
  );

  const domains = CITATION_DOMAINS.filter((item) => {
    if (domainCategory !== "all" && item.category !== domainCategory) return false;
    if (!domainQuery) return true;
    return item.domain.includes(domainQuery.toLowerCase());
  });

  const urls = CITATION_URLS.filter((item) => {
    if (urlCategory !== "all" && item.category !== urlCategory) return false;
    if (urlPageType !== "all" && item.pageType !== urlPageType) return false;
    if (!urlQuery) return true;
    const q = urlQuery.toLowerCase();
    return item.title.toLowerCase().includes(q) || item.domain.includes(q) || item.url.toLowerCase().includes(q);
  });

  const shoppingProducts = CITATION_GOOGLE_SHOPPING.shopping.products.filter(
    (item) => shoppingFilter === "all" || item.attribution === shoppingFilter || (shoppingFilter === "competitor" && item.attribution === "competitor"),
  );

  const changeRows = (() => {
    switch (changeTab) {
      case "new_pages":
        return CITATION_WHATS_CHANGED.newUrls.map((item) => ({
          id: item.url,
          label: stripUrl(item.url),
          detail: `0 → ${item.count} citations across ${item.promptCount} prompts`,
          href: item.url,
          tone: "new" as const,
        }));
      case "dropped_pages":
        return CITATION_WHATS_CHANGED.droppedUrls.map((item) => ({
          id: item.url,
          label: stripUrl(item.url),
          detail: `${item.previousCount} → ${item.currentCount} citations`,
          href: item.url,
          tone: "drop" as const,
        }));
      case "new_domains":
        return CITATION_WHATS_CHANGED.newDomains.map((item) => ({
          id: item.domain,
          label: item.domain,
          detail: `${item.count} citations in the current period`,
          href: `https://${item.domain}`,
          tone: "new" as const,
        }));
      case "dropped_domains":
        return CITATION_WHATS_CHANGED.droppedDomains.map((item) => ({
          id: item.domain,
          label: item.domain,
          detail: `${item.previousCount} citations last period, none now`,
          href: `https://${item.domain}`,
          tone: "drop" as const,
        }));
    }
  })();

  return (
    <>
      {!embedded ? (
        <PageHeader
          title="Citations"
          subtitle="See which sources LLMs cite when responding to your prompts."
          info="Competitor domains are the ones in settings. Sample data."
        >
          <FilterBar />
        </PageHeader>
      ) : (
        <div className="flex justify-end">
          <ChartFilters modelId="sources-citations-model" rangeId="sources-citations-range" compact />
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard
          title="Brand citation share"
          tip="Share of all citations that link to your brand domain."
          value={`${brandShare}%`}
        />
        <StatCard
          title="Unique domains"
          tip="Distinct domains cited across prompt evaluations in this period."
          value={CITATION_DOMAINS.length.toLocaleString()}
        />
        <StatCard
          title="Total citations"
          tip="External websites cited by AI models across evaluations."
          value={totalCitations.toLocaleString()}
          className="col-span-2 sm:col-span-1"
        />
      </div>

      <Panel
        title="Citation categories"
        extra={<span className="text-xs text-muted-foreground">% of citations / day · sample</span>}
      >
        <div className="mb-3 flex flex-wrap gap-3 text-xs">
          {(Object.keys(CITATION_CATEGORY_META) as CitationCategoryKey[]).map((key) => (
            <span key={key} className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full" style={{ background: CITATION_CATEGORY_META[key].color }} />
              {CITATION_CATEGORY_META[key].label}
            </span>
          ))}
        </div>
        <div className="h-52">
          <StackedShareChart
            data={categorySeries}
            config={categoryConfig}
            keys={Object.keys(CITATION_CATEGORY_META) as CitationCategoryKey[]}
          />
        </div>
      </Panel>

      <Panel
        title="Citation page types"
        extra={<span className="text-xs text-muted-foreground">Inferred from URL + title · sample</span>}
      >
        <div className="mb-3 flex flex-wrap gap-3 text-xs">
          {CITATION_PAGE_TYPES.map((item) => (
            <span key={item.key} className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full" style={{ background: CITATION_PAGE_TYPE_META[item.key].color }} />
              {item.label}
            </span>
          ))}
        </div>
        <div className="h-52">
          <StackedShareChart
            data={pageTypeSeries}
            config={pageTypeConfig}
            keys={CITATION_PAGE_TYPES.map((item) => item.key)}
          />
        </div>
      </Panel>

      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <Panel title="Recent changes" extra={<span className="text-xs text-muted-foreground">vs prior period</span>}>
          <UnderlineTabs tabs={CHANGE_TABS} activeKey={changeTab} onSelect={setChangeTab} />
          <ul className="mt-2 flex flex-col">
            {changeRows.map((row) => (
              <li key={row.id} className="border-t border-border/60 py-2 first:border-0">
                <a href={row.href} target="_blank" rel="noopener noreferrer" className="group flex items-start gap-2">
                  {row.tone === "new" ? (
                    <IconPlus className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
                  ) : (
                    <IconArrowDownRight className="mt-0.5 size-3.5 shrink-0 text-red-600" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="inline-flex items-center gap-1 text-sm font-medium group-hover:underline">
                      <span className="truncate">{row.label}</span>
                      <IconExternalLink className="size-3 opacity-0 transition-opacity group-hover:opacity-100" />
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{row.detail}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Content gaps" extra={<span className="text-xs text-muted-foreground">competitors cited, brand not</span>}>
          <ul className="flex flex-col">
            {CITATION_CONTENT_GAPS.map((prompt) => (
              <li key={prompt.id} className="flex items-start gap-2 border-t border-border/60 py-2 first:border-0">
                <IconAlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{prompt.value}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {prompt.uniqueCompetitors} competitors cited {prompt.competitorCitationCount} times — brand cited 0
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <Panel title="Top domains">
        <div className="mb-3 flex flex-col gap-3">
          <UnderlineTabs
            tabs={[{ key: "all", label: "All Sources" }, ...CITATION_CATEGORIES.map((c) => ({ key: c.key, label: c.label }))]}
            activeKey={domainCategory}
            onSelect={setDomainCategory}
          />
          <Input
            value={domainQuery}
            onChange={(e) => setDomainQuery(e.target.value)}
            placeholder="Search domains"
            aria-label="Search domains"
            className="max-w-sm bg-background"
          />
        </div>
        <div className="flex flex-col">
          {domains.map((item) => (
            <div key={item.domain} className="flex items-center gap-3 border-t border-border/60 py-2 first:border-0">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.domain}</span>
              <Badge variant="secondary">{CITATION_CATEGORY_META[item.category].label}</Badge>
              {item.changePercent == null ? (
                <Badge className="border-0 bg-emerald-100 text-emerald-700 shadow-none">NEW</Badge>
              ) : (
                <span
                  className={cn(
                    "w-12 text-right text-xs tabular-nums",
                    item.changePercent > 0 && "text-emerald-600",
                    item.changePercent < 0 && "text-red-600",
                    item.changePercent === 0 && "text-muted-foreground",
                  )}
                >
                  {item.changePercent > 0 ? "+" : ""}
                  {item.changePercent}%
                </span>
              )}
              <span className="w-12 text-right text-sm tabular-nums">{item.count}</span>
            </div>
          ))}
          {domains.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No domains match.</p> : null}
        </div>
      </Panel>

      <Panel title="Top URLs">
        <div className="mb-3 flex flex-col gap-3">
          <UnderlineTabs
            tabs={[{ key: "all", label: "All Sources" }, ...CITATION_CATEGORIES.map((c) => ({ key: c.key, label: c.label }))]}
            activeKey={urlCategory}
            onSelect={setUrlCategory}
          />
          <UnderlineTabs
            tabs={[
              { key: "all", label: "All Page Types" },
              ...CITATION_PAGE_TYPES.map((p) => ({ key: p.key, label: p.label })),
            ]}
            activeKey={urlPageType}
            onSelect={setUrlPageType}
          />
          <Input
            value={urlQuery}
            onChange={(e) => setUrlQuery(e.target.value)}
            placeholder="Search URLs"
            aria-label="Search URLs"
            className="max-w-sm bg-background"
          />
        </div>
        <div className="flex flex-col">
          {urls.map((item) => (
            <div key={item.url} className="border-t border-border/60 py-2 first:border-0">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{item.title}</p>
                  <p className="truncate text-xs text-muted-foreground">{stripUrl(item.url)}</p>
                </div>
                {item.isNew ? <Badge className="border-0 bg-emerald-100 text-emerald-700 shadow-none">NEW</Badge> : null}
                <span className="text-sm tabular-nums">{item.count}</span>
              </div>
              <div className="mt-1 flex flex-wrap gap-2 text-xs text-muted-foreground">
                <span>{CITATION_CATEGORY_META[item.category].label}</span>
                <span>·</span>
                <span>{CITATION_PAGE_TYPE_META[item.pageType as CitationPageTypeKey].label}</span>
                {item.avgPosition != null ? (
                  <>
                    <span>·</span>
                    <span>avg pos {item.avgPosition.toFixed(1)}</span>
                  </>
                ) : null}
                {item.promptCount != null ? (
                  <>
                    <span>·</span>
                    <span>{item.promptCount} prompts</span>
                  </>
                ) : null}
              </div>
            </div>
          ))}
          {urls.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No URLs match.</p> : null}
        </div>
      </Panel>

      <Panel
        title="Google Shopping"
        extra={<span className="text-xs text-muted-foreground">AI Mode product cards · kept separate from citation mix</span>}
      >
        <div className="mb-3 flex flex-wrap gap-4 text-sm">
          <span>
            <b className="tabular-nums">{CITATION_GOOGLE_SHOPPING.shopping.totalCitations}</b> product inclusions
          </span>
          <span>
            Brand <b className="tabular-nums">{CITATION_GOOGLE_SHOPPING.shopping.brandCount}</b>
          </span>
          <span>
            Competitor <b className="tabular-nums">{CITATION_GOOGLE_SHOPPING.shopping.competitorCount}</b>
          </span>
        </div>
        <UnderlineTabs
          tabs={[
            { key: "all", label: `All (${CITATION_GOOGLE_SHOPPING.shopping.productCounts.all})` },
            { key: "brand", label: `Brand (${CITATION_GOOGLE_SHOPPING.shopping.productCounts.brand})` },
            { key: "competitor", label: `Competitor (${CITATION_GOOGLE_SHOPPING.shopping.productCounts.competitor})` },
          ]}
          activeKey={shoppingFilter}
          onSelect={setShoppingFilter}
        />
        <ul className="mt-2 flex flex-col">
          {shoppingProducts.map((product) => (
            <li key={product.name} className="flex items-center gap-3 border-t border-border/60 py-2 first:border-0">
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  product.attribution === "brand" && "bg-emerald-500",
                  product.attribution === "competitor" && "bg-red-500",
                  product.attribution === "other" && "bg-slate-400",
                )}
              />
              <span className="min-w-0 flex-1 truncate text-sm">{product.name}</span>
              <span className="text-xs text-muted-foreground">
                {product.attribution === "competitor" ? product.competitorName : product.attribution}
              </span>
              <span className="tabular-nums text-sm">{product.count}</span>
            </li>
          ))}
        </ul>
        <div className="mt-4 border-t border-border pt-3">
          <p className="mb-2 text-xs font-medium text-muted-foreground">Related search queries</p>
          <ul className="flex flex-col gap-1.5">
            {CITATION_GOOGLE_SHOPPING.search.queries.map((q) => (
              <li key={q.query} className="flex justify-between gap-3 text-sm">
                <span className="truncate">{q.query}</span>
                <span className="tabular-nums text-muted-foreground">{q.count}</span>
              </li>
            ))}
          </ul>
        </div>
      </Panel>

      <Panel title="Reddit" extra={<span className="text-xs text-muted-foreground">Top cited subreddits</span>}>
        <ul className="flex flex-col">
          {CITATION_SUBREDDITS.map((sub) => {
            const open = expandedSub === sub.name;
            return (
              <li key={sub.name} className="border-t border-border/60 first:border-0">
                <div className="flex items-center justify-between gap-3 py-2">
                  <button
                    type="button"
                    onClick={() => setExpandedSub(open ? null : sub.name)}
                    className="flex min-w-0 items-center gap-1.5 text-left"
                  >
                    <IconChevronDown className={cn("size-3.5 text-muted-foreground transition-transform", !open && "-rotate-90")} />
                    <span className="truncate text-sm font-medium">{sub.name}</span>
                    {sub.allNew ? (
                      <Badge className="border-0 bg-emerald-100 text-emerald-700 shadow-none">NEW</Badge>
                    ) : null}
                    {!sub.allNew && sub.newPages > 0 ? (
                      <span className="text-[10px] text-emerald-600">+{sub.newPages} new</span>
                    ) : null}
                    {sub.hasDropped ? <span className="text-[10px] text-red-500">some dropped</span> : null}
                  </button>
                  <span className="tabular-nums text-sm font-semibold">{sub.count}</span>
                </div>
                {open ? (
                  <ul className="mb-2 ml-5 flex flex-col gap-1">
                    {sub.pages.map((page) => (
                      <li key={page.url} className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                        <span className="truncate">{page.title}</span>
                        <span className="tabular-nums">{page.count}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      </Panel>
    </>
  );
}

function StatCard({
  title,
  tip,
  value,
  className,
}: {
  title: string;
  tip: string;
  value: string;
  className?: string;
}) {
  return (
    <Panel className={className}>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {title}
        <Tooltip>
          <TooltipTrigger render={<IconInfoCircle className="size-3.5 cursor-help" aria-label={`About ${title}`} />} />
          <TooltipContent className="max-w-xs text-sm font-normal">{tip}</TooltipContent>
        </Tooltip>
      </p>
      <p className="text-3xl font-bold tabular-nums">{value}</p>
    </Panel>
  );
}

function UnderlineTabs<T extends string>({
  tabs,
  activeKey,
  onSelect,
}: {
  tabs: readonly { key: T; label: string }[];
  activeKey: T | string;
  onSelect: (key: T) => void;
}) {
  return (
    <nav className="-mb-px flex gap-4 overflow-x-auto border-b border-border" aria-label="Tabs">
      {tabs.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          onClick={() => onSelect(key)}
          className={cn(
            "shrink-0 cursor-pointer whitespace-nowrap border-b-2 pb-2.5 text-xs font-medium transition-colors",
            activeKey === key
              ? "border-foreground text-foreground"
              : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}

function StackedShareChart({
  data,
  config,
  keys,
}: {
  data: Array<Record<string, string | number>>;
  config: ChartConfig;
  keys: string[];
}) {
  return (
    <ChartContainer config={config} className="aspect-auto h-full w-full">
      <AreaChart accessibilityLayer data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={28} tickMargin={8} />
        <ChartTooltip content={<ChartTooltipContent indicator="line" />} />
        {keys.map((key) => (
          <Area
            key={key}
            dataKey={key}
            type="monotone"
            stackId="1"
            stroke={`var(--color-${key})`}
            fill={`var(--color-${key})`}
            fillOpacity={0.35}
            isAnimationActive={false}
          />
        ))}
      </AreaChart>
    </ChartContainer>
  );
}

function stripUrl(url: string) {
  return url.replace(/^https?:\/\//, "").replace(/^www\./, "");
}
