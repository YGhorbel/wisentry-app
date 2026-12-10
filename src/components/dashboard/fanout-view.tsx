"use client";

import { ChevronDownIcon, ChevronRightIcon, InfoIcon, SearchIcon } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/shadcn/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/shadcn/tooltip";
import type {
  FanoutPromptView,
  FanoutTopQueryView,
  FanoutWordView,
  SearchesView,
  Sourced,
} from "@/lib/dashboard/source/types";
import { cn } from "@/lib/utils";
import { FilterBar, PageHeader } from "./chrome";
import { SourcedState } from "./sourced-state";

type FanoutVariation = FanoutPromptView["variations"][number];
type FanoutTopQuery = FanoutTopQueryView;
type FanoutWordChange = FanoutWordView;

type SortKey = "queries" | "avg";
type TopSort = "prompts" | "runs";
type WordTab = "added" | "preserved" | "dropped";

const PROMPT_GRID =
  "grid grid-cols-[1.25rem_1fr_3.5rem] items-center gap-2 sm:grid-cols-[1.25rem_1fr_4.5rem_7rem] sm:gap-3";
const TOP_GRID = "grid grid-cols-[1.25rem_1fr_5rem_5.5rem] items-center gap-3";
const FANOUT_PURPLE = "var(--app-chart-2)";
const CLOUD_PALETTE = [
  "var(--app-chart-2)",
  "var(--app-primary)",
  "var(--app-link)",
  "var(--app-chart-7)",
  "var(--app-success)",
  "var(--app-chart-5)",
  "var(--app-chart-4)",
];

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "but", "of", "to", "in", "on", "for", "with", "by", "at",
  "from", "as", "is", "are", "was", "were", "be", "what", "which", "who", "how", "when",
  "where", "why", "that", "this", "these", "those", "it", "its", "you", "your", "i", "me",
  "my", "we", "our", "they", "them", "their", "should", "can", "could", "do", "does", "did",
]);

function normTok(word: string) {
  return word.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function promptKeywords(prompt: string) {
  return new Set(
    prompt
      .split(/\s+/)
      .map(normTok)
      .filter((w) => w.length > 1 && !STOPWORDS.has(w)),
  );
}

function InfoTip({ children }: { children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="cursor-help" />}>
        <InfoIcon className="size-3.5 text-muted-foreground/60" aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-sm font-normal">{children}</TooltipContent>
    </Tooltip>
  );
}

function StatCard({ label, value, tip }: { label: string; value: ReactNode; tip: ReactNode }) {
  return (
    <Card className="border-slate-200 bg-slate-50/70 py-4 shadow-none">
      <CardContent className="max-sm:px-4">
        <div className="flex items-center gap-1 text-xs text-muted-foreground sm:text-sm">
          {label}
          <InfoTip>{tip}</InfoTip>
        </div>
        <div className="mt-1.5 text-2xl font-bold tabular-nums sm:text-3xl">{value}</div>
      </CardContent>
    </Card>
  );
}

function SortHead<K extends string>({
  k,
  label,
  sort,
  setSort,
}: {
  k: K;
  label: string;
  sort: K;
  setSort: (k: K) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => setSort(k)}
      className={cn(
        "cursor-pointer uppercase tracking-wide hover:text-foreground",
        sort === k ? "text-foreground" : "",
      )}
    >
      {label}
    </button>
  );
}

function VariationLine({ variation, keywords }: { variation: FanoutVariation; keywords: Set<string> }) {
  const seen = new Map<string, number>();
  const segs = variation.query
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      const n = seen.get(w) ?? 0;
      seen.set(w, n + 1);
      return { text: w, bold: keywords.has(normTok(w)), key: `${w}:${n}` };
    });
  return (
    <div className="flex items-baseline justify-between gap-4">
      <div className="min-w-0 text-sm leading-6 break-words">
        {segs.map((s) => (
          <span key={s.key} className={s.bold ? "font-semibold text-foreground" : "text-muted-foreground"}>
            {s.text}{" "}
          </span>
        ))}
      </div>
      <span className="shrink-0 text-sm tabular-nums text-muted-foreground" title="Times engines ran this search">
        {variation.count.toLocaleString()}×
      </span>
    </div>
  );
}

function WordCloud({ terms }: { terms: { term: string; count: number }[] }) {
  const items = [...terms].sort((a, b) => b.count - a.count).slice(0, 48);
  if (items.length === 0) {
    return <div className="py-6 text-center text-sm text-muted-foreground">No terms for this period.</div>;
  }
  const max = Math.max(...items.map((i) => i.count));
  const min = Math.min(...items.map((i) => i.count));
  const scale = (count: number) =>
    max === min ? 0.6 : (Math.sqrt(count) - Math.sqrt(min)) / (Math.sqrt(max) - Math.sqrt(min));
  const ordered: typeof items = [];
  items.forEach((it, i) => {
    if (i % 2 === 0) ordered.push(it);
    else ordered.unshift(it);
  });
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 leading-tight">
      {ordered.map((it) => {
        const t = scale(it.count);
        const color = CLOUD_PALETTE[Math.min(CLOUD_PALETTE.length - 1, Math.round((1 - t) * (CLOUD_PALETTE.length - 1)))];
        return (
          <span
            key={it.term}
            title={`${it.term} · ${it.count.toLocaleString()}`}
            className="font-semibold"
            style={{ fontSize: Math.round(13 + t * 27), color, opacity: 0.62 + t * 0.38 }}
          >
            {it.term}
          </span>
        );
      })}
    </div>
  );
}

function ProgressBars({ items }: { items: { label: string; count: number; suffix?: ReactNode }[] }) {
  const max = Math.max(...items.map((i) => i.count), 1);
  return (
    <div className="space-y-4">
      {items.map((item) => (
        <div key={item.label} className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-sm font-medium">{item.label}</span>
            <div className="flex shrink-0 items-center gap-2">
              <span className="text-sm tabular-nums">{item.count.toLocaleString()}</span>
              {item.suffix}
            </div>
          </div>
          <div className="relative h-2 w-full overflow-hidden rounded-full bg-primary/10">
            <div
              className="h-full rounded-full transition-all"
              style={{ width: `${(item.count / max) * 100}%`, backgroundColor: FANOUT_PURPLE }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function Prompts({ promptId, prompts: all }: { promptId?: string | null; prompts: FanoutPromptView[] }) {
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const seed = promptId ? all.filter((p) => p.id === promptId) : all;
    return new Set(seed[0]?.id ? [seed[0].id] : []);
  });
  const [sort, setSort] = useState<SortKey>("queries");
  const [search, setSearch] = useState("");

  const rows = useMemo(() => {
    const base = promptId ? all.filter((p) => p.id === promptId) : all;
    const s = search.trim().toLowerCase();
    const list = s
      ? base.filter(
          (p) =>
            p.text.toLowerCase().includes(s) ||
            p.variations.some((v) => v.query.toLowerCase().includes(s)),
        )
      : base;
    return [...list].sort((a, b) =>
      sort === "avg"
        ? b.avg - a.avg || b.queries - a.queries
        : b.queries - a.queries,
    );
  }, [all, promptId, search, sort]);

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Card className="gap-4 border-slate-200 bg-slate-50/70 shadow-none">
      <CardHeader>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div>
            <CardTitle className="flex items-center gap-1.5 text-base">
              Prompts
              <InfoTip>
                Each prompt&apos;s fan-out: how many searches it generates (Queries) and how many per run that searched
                (Avg/Prompt Run). Expand a prompt to see the searches, with your prompt&apos;s keywords bolded.
              </InfoTip>
            </CardTitle>
            <CardDescription>The web searches each prompt triggers.</CardDescription>
          </div>
          <div className="relative w-full shrink-0 sm:w-64">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search prompts..."
              className="h-8 bg-background pl-8 text-sm shadow-xs"
            />
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className={cn(PROMPT_GRID, "border-b py-2 text-xs font-medium text-muted-foreground/80")}>
          <span />
          <span className="uppercase tracking-wide">Prompt</span>
          <span className="text-right">
            <SortHead k="queries" label="Queries" sort={sort} setSort={setSort} />
          </span>
          <span className="text-right max-sm:hidden">
            <SortHead k="avg" label="Avg/Prompt Run" sort={sort} setSort={setSort} />
          </span>
        </div>
        <div className="divide-y divide-border">
          {rows.map((p) => {
            const isOpen = expanded.has(p.id);
            const keywords = isOpen ? promptKeywords(p.text) : null;
            return (
              <div key={p.id} className="py-1">
                <button
                  type="button"
                  onClick={() => toggle(p.id)}
                  className={cn(PROMPT_GRID, "w-full cursor-pointer rounded-sm py-2 text-left hover:bg-(--app-sidebar)")}
                  aria-expanded={isOpen}
                >
                  <span className="text-muted-foreground">
                    {isOpen ? <ChevronDownIcon className="size-4" aria-hidden="true" /> : <ChevronRightIcon className="size-4" aria-hidden="true" />}
                  </span>
                  <span className="min-w-0">
                    <span className="line-clamp-2 text-sm font-medium sm:line-clamp-1" title={p.text}>
                      {p.text}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {p.variations.length.toLocaleString()} variations
                    </span>
                  </span>
                  <span className="text-right text-sm tabular-nums">{p.queries.toLocaleString()}</span>
                  <span className="text-right text-sm tabular-nums max-sm:hidden">{p.avg.toLocaleString()}</span>
                </button>
                {isOpen && keywords ? (
                  <div className="mr-2 mb-3 ml-8 space-y-2 border-l border-border pl-4">
                    {p.variations.map((v) => (
                      <VariationLine key={v.query} variation={v} keywords={keywords} />
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
          {rows.length === 0 ? (
            <div className="py-6 text-center text-sm text-muted-foreground">No prompts match your search.</div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

function TopQueries({ topQueries }: { topQueries: FanoutTopQueryView[] }) {
  const [sort, setSort] = useState<TopSort>("prompts");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const rows: FanoutTopQuery[] =
    sort === "prompts"
      ? [...topQueries].sort((a, b) => b.prompts - a.prompts || b.runs - a.runs)
      : [...topQueries].sort((a, b) => b.runs - a.runs || b.prompts - a.prompts);

  const toggle = (query: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(query)) next.delete(query);
      else next.add(query);
      return next;
    });

  return (
    <Card className="gap-4 border-slate-200 bg-slate-50/70 shadow-none">
      <CardHeader>
        <CardTitle className="flex items-center gap-1.5 text-base">
          Top Queries
          <InfoTip>
            The searches with the widest reach — sort by how many distinct prompts triggered them, or how many prompt
            runs issued them. Expand a query to see the prompts behind it.
          </InfoTip>
        </CardTitle>
        <CardDescription>The searches that recur across your prompts.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className={cn(TOP_GRID, "border-b py-2 text-xs font-medium text-muted-foreground/80")}>
          <span />
          <span className="uppercase tracking-wide">Query</span>
          <span className="text-right">
            <SortHead k="prompts" label="Prompts" sort={sort} setSort={setSort} />
          </span>
          <span className="text-right">
            <SortHead k="runs" label="Prompt Runs" sort={sort} setSort={setSort} />
          </span>
        </div>
        <div className="divide-y divide-border">
          {rows.map((q) => {
            const isOpen = expanded.has(q.query);
            return (
              <div key={q.query} className="py-1">
                <button
                  type="button"
                  onClick={() => toggle(q.query)}
                  className={cn(TOP_GRID, "w-full cursor-pointer rounded-sm py-2 text-left hover:bg-(--app-sidebar)")}
                  aria-expanded={isOpen}
                >
                  <span className="text-muted-foreground">
                    {isOpen ? <ChevronDownIcon className="size-4" aria-hidden="true" /> : <ChevronRightIcon className="size-4" aria-hidden="true" />}
                  </span>
                  <span className="min-w-0 truncate text-sm" title={q.query}>
                    {q.query}
                  </span>
                  <span className="text-right text-sm tabular-nums">{q.prompts.toLocaleString()}</span>
                  <span className="text-right text-sm tabular-nums">{q.runs.toLocaleString()}</span>
                </button>
                {isOpen ? (
                  <div className="mr-2 mb-3 ml-8 space-y-1.5 border-l border-border pl-4">
                    {q.promptRefs.map((p) => (
                      <div key={p.promptId} className="flex items-baseline justify-between gap-4">
                        <span className="min-w-0 truncate text-sm">{p.promptValue}</span>
                        <span
                          className="shrink-0 text-sm tabular-nums text-muted-foreground"
                          title="Runs of this prompt that issued the search"
                        >
                          {p.runs.toLocaleString()}×
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

const WORD_TAB_HELP: Record<WordTab, string> = {
  added: "Words engines add that weren't in your prompt — the intent they layer on (e.g. “best”, “2026”, “vs”).",
  preserved: "Words from your prompt engines keep in their searches.",
  dropped: "Words from your prompt engines leave out of their searches.",
};

function QueryWords({ terms, wordChanges }: { terms: SearchesView["terms"]; wordChanges: SearchesView["wordChanges"] }) {
  const [tab, setTab] = useState<WordTab>("added");
  const [hideStop, setHideStop] = useState(true);
  const words: FanoutWordChange[] = wordChanges[tab];
  const shown = hideStop ? words.filter((w) => !w.isStop) : words;
  const items = shown.slice(0, 18).map((w) => ({
    label: w.word,
    count: w.count,
    suffix: <span className="text-xs tabular-nums text-muted-foreground">{w.sharePct}%</span>,
  }));

  return (
    <div className="space-y-6">
      <Card className="border-slate-200 bg-slate-50/70 py-4 shadow-none">
        <CardContent>
          <WordCloud terms={terms} />
        </CardContent>
      </Card>
      <Card className="gap-4 border-slate-200 bg-slate-50/70 shadow-none">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-1.5 text-base">
                Word Changes
                <InfoTip>{WORD_TAB_HELP[tab]}</InfoTip>
              </CardTitle>
              <CardDescription>How engines rewrite your prompt wording.</CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  checked={hideStop}
                  onChange={(e) => setHideStop(e.target.checked)}
                  className="size-3.5 rounded border-border"
                />
                Hide stop words
              </label>
              <div className="flex rounded-lg border border-border bg-background p-0.5 text-sm shadow-xs">
                {(["added", "preserved", "dropped"] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTab(key)}
                    className={cn(
                      "rounded-md px-2.5 py-1 capitalize",
                      tab === key ? "bg-(--app-sidebar) font-medium text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {key}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {items.length > 0 ? (
            <ProgressBars items={items} />
          ) : (
            <div className="py-6 text-center text-sm text-muted-foreground">
              No {tab} words{hideStop ? " (try showing stop words)" : ""}.
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function FanoutBody({ data, promptId }: { data: SearchesView; promptId: string | null }) {
  const stats = data.stats;
  const unknownRuns = stats.totalRuns - stats.fanoutRuns;

  return (
    <>
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <StatCard
            label="Search Prompt Runs"
            value={stats.totalRuns.toLocaleString()}
            tip="How many times your prompts were run against engines configured with web search. An engine may still choose not to execute a search on a given run."
          />
          <StatCard
            label="Prompt Runs w/ Unknown Queries"
            value={unknownRuns.toLocaleString()}
            tip={
              <>
                <p>
                  Search-enabled runs without known queries. The engine may have chosen not to search at all, searched
                  with just the prompt itself, or searched without revealing its queries.
                </p>
                <div className="mt-2 space-y-0.5 border-t border-border/60 pt-2">
                  {stats.byModel.map((m) => (
                    <div key={m.model} className="flex items-center justify-between gap-3">
                      <span>{m.model}</span>
                      <span className="tabular-nums">{m.unknown.toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </>
            }
          />
          <StatCard
            label="Prompt Runs w/ Known Queries"
            value={stats.fanoutRuns.toLocaleString()}
            tip={
              <>
                <p>
                  Prompt runs that produced at least one web search. Some engines do not expose web searches, so this
                  number may be lower than expected.
                </p>
                <div className="mt-2 space-y-0.5 border-t border-border/60 pt-2">
                  {stats.byModel.map((m) => (
                    <div key={m.model} className="flex items-center justify-between gap-3">
                      <span>{m.model}</span>
                      <span className="tabular-nums">{m.fanoutRuns.toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </>
            }
          />
          <StatCard
            label="Average Fan-Out"
            value={stats.avgQueriesPerFanoutRun.toLocaleString()}
            tip="Average queries per run that had at least one web query."
          />
        </div>

        <Tabs defaultValue="fanout" className="gap-4">
          <TabsList className="max-w-full">
            <TabsTrigger value="fanout" className="max-[380px]:text-xs">
              Prompt Fan-Out
            </TabsTrigger>
            <TabsTrigger value="top-queries" className="max-[380px]:text-xs">
              Top Queries
            </TabsTrigger>
            <TabsTrigger value="words" className="max-[380px]:text-xs">
              Query Words
            </TabsTrigger>
          </TabsList>
          <TabsContent value="fanout">
            <Prompts promptId={promptId} prompts={data.prompts} />
          </TabsContent>
          <TabsContent value="top-queries">
            <TopQueries topQueries={data.topQueries} />
          </TabsContent>
          <TabsContent value="words">
            <QueryWords terms={data.terms} wordChanges={data.wordChanges} />
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}

/** `value` comes from the server load: undefined means loading, and the state wrapper shows empty, error or SAMPLE/Live. */
export function FanoutView({
  value,
  embedded = false,
  promptId = null,
  onRetry,
}: {
  value: Sourced<SearchesView> | undefined;
  embedded?: boolean;
  promptId?: string | null;
  onRetry?: () => void;
}) {
  return (
    <>
      {!embedded ? (
        <PageHeader
          title="Query Fan-Out"
          subtitle="The web searches AI engines run when answering your prompts."
          info={
            <p>
              When an AI engine with web search capabilities responds to a prompt, it may choose to make a number of web
              searches before creating its answer. These underlying web searches, or web queries, are only available for
              some engines. Sample data.
            </p>
          }
        >
          <FilterBar />
        </PageHeader>
      ) : null}

      <SourcedState value={value} onRetry={onRetry}>
        {(data) => <FanoutBody data={data} promptId={promptId} />}
      </SourcedState>
    </>
  );
}
