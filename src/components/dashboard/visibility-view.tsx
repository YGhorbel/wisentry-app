"use client";

import { ArrowUpDown } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { Badge } from "@/components/shadcn/badge";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/shadcn/select";
import { BRAND, GRADE_STYLES, TAGS, snapshot } from "@/lib/dashboard/data";
import { sectionHref } from "@/lib/dashboard/sections";
import type { MentionsView } from "@/lib/dashboard/source/types";
import {
  DEFAULT_PROMPT_ORDER,
  PROMPT_ORDER_OPTIONS,
  coercePromptOrder,
  liveVisibilityTotals,
  orderPrompts,
  promptVisibilityRows,
  visibilityGrade,
  visibilityTotals,
} from "@/lib/dashboard/visibility";
import { cn } from "@/lib/utils";
import { FilterBar, PageHeader } from "./chrome";
import { useDashFilters } from "./shell";
import { VisibilityBar } from "./visibility-bar";
import { VisibilityChart } from "./visibility-chart";

const ORDER_ITEMS = PROMPT_ORDER_OPTIONS.map((option) => ({ value: option.value, label: option.label }));

const LINK_CLASS = "text-muted-foreground hover:text-foreground hover:underline";

export function VisibilityView({
  embedded = false,
  promptId = null,
  isSample = true,
  brand,
  live,
}: {
  embedded?: boolean;
  /** Defaults to true so the SAMPLE label is never lost. */
  isSample?: boolean;
  promptId?: string | null;
  /** The brand the info text names. Sample mode defaults to the sample brand; live with no brand uses a neutral sentence. */
  brand?: string | null;
  /** Live rows, totals and dates from the server load. Without it the view draws the sample for the chosen filters. */
  live?: Pick<MentionsView, "promptRows" | "totals" | "snapshot">;
}) {
  const { model, range } = useDashFilters();
  const brandName = brand ?? (isSample ? BRAND.name : null);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const order = coercePromptOrder(params.get("order"));
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState("all");
  const dates = live ? live.snapshot.dates : snapshot(range, model).dates;
  const tags = useMemo(() => (live ? [...new Set(live.promptRows.flatMap((row) => row.tags))] : TAGS), [live]);

  const setOrder = (next: string) => {
    const sp = new URLSearchParams(params.toString());
    if (next === DEFAULT_PROMPT_ORDER) sp.delete("order");
    else sp.set("order", next);
    const qs = sp.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = (live ? live.promptRows : promptVisibilityRows(range, model))
      .filter((row) => !promptId || row.id === promptId)
      .filter((row) => tag === "all" || row.tags.includes(tag))
      .filter((row) => row.value.toLowerCase().includes(needle));
    return orderPrompts(filtered, order);
  }, [live, model, order, promptId, query, range, tag]);

  const totals = useMemo(() => (live ? liveVisibilityTotals(live, rows) : visibilityTotals(range, rows)), [live, range, rows]);

  return (
    <>
      {!embedded ? (
        <PageHeader
          title="Visibility"
          subtitle="See how LLMs are evaluating prompts related to your brand."
          info={`Visibility is the share of answers to that prompt that mention ${brandName ?? "your brand"}.${isSample ? " Sample data." : ""}`}
        >
          <FilterBar search={query} onSearch={setQuery} placeholder="Search prompts" />
        </PageHeader>
      ) : (
        <div className="max-w-xs">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search prompts"
            aria-label="Search prompts"
            className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </div>
      )}
      <VisibilityBar totals={totals} isSample={isSample} />
      {!promptId ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTag("all")}
            className={cn(
              "rounded-full px-3 py-1 text-xs",
              tag === "all" ? "bg-foreground text-background" : "bg-white text-muted-foreground",
            )}
          >
            All tags
          </button>
          {tags.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setTag(item)}
              className={cn(
                "rounded-full px-3 py-1 text-xs capitalize",
                tag === item ? "bg-foreground text-background" : "bg-white text-muted-foreground",
              )}
            >
              {item}
            </button>
          ))}
          <div className="ml-auto">
            <Select
              items={ORDER_ITEMS}
              value={order}
              onValueChange={(next) => {
                if (next) setOrder(next);
              }}
            >
              <SelectTrigger aria-label="Sort prompts" size="sm" className="min-w-44 bg-background font-normal shadow-xs">
                <ArrowUpDown className="text-muted-foreground" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end" alignItemWithTrigger={false}>
                <SelectGroup>
                  {ORDER_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        </div>
      ) : null}
      <div className="space-y-3">
        {rows.map((row) => {
          const style = GRADE_STYLES[visibilityGrade(row.brandMentionPct)];
          return (
            <section key={row.id} className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <Link
                    href={sectionHref("mentions", "visibility", row.id)}
                    className="text-sm font-medium break-words hover:underline"
                  >
                    {row.value}
                  </Link>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {row.tags.join(" · ")} · position {row.position.toFixed(1)}
                  </p>
                </div>
                <Badge variant="outline" className={cn("border", style.card, style.text)}>
                  {row.brandMentionPct}% Visibility
                </Badge>
              </div>
              <div className="h-60 min-h-0 px-2 pt-2 pb-1">
                <VisibilityChart dates={dates} series={row.series} />
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-slate-200 px-3 py-2 text-xs">
                <Link href={sectionHref("mentions", "runs", row.id)} className={LINK_CLASS}>
                  Mentions
                </Link>
                <Link href={sectionHref("answers", "responses", row.id)} className={LINK_CLASS}>
                  Answers
                </Link>
                <Link href={sectionHref("sources", "citations", row.id)} className={LINK_CLASS}>
                  Sources
                </Link>
                <Link href={sectionHref("searches", "web-queries", row.id)} className={LINK_CLASS}>
                  Searches
                </Link>
              </div>
            </section>
          );
        })}
        {rows.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No prompts match.</p>}
      </div>
    </>
  );
}
