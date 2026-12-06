"use client";

import { createContext, useContext, type ReactNode } from "react";
import { NoEvidenceCard } from "@/components/studio/AnswerStates";
import type { BoardData, Sourced } from "@/lib/dashboard/source/types";
import type { WidgetId } from "@/lib/dashboard/widget-registry";
import { SourcedState } from "./sourced-state";

type SectionKey = keyof BoardData;
type ViewOf<K extends SectionKey> = Extract<BoardData[K], { status: "ok" }>["data"];

/** Live board data (A2b). `null` is the sample board: every widget keeps its own sample data. */
const BoardDataContext = createContext<BoardData | null>(null);

export function BoardDataProvider({ value, children }: { value: BoardData; children: ReactNode }) {
  return <BoardDataContext.Provider value={value}>{children}</BoardDataContext.Provider>;
}

/** Live: the provider. Sample (no `live`): the children as they are. */
export function BoardScope({ live, children }: { live?: BoardData; children: ReactNode }) {
  return live ? <BoardDataProvider value={live}>{children}</BoardDataProvider> : <>{children}</>;
}

/** The live board data, or `null` on the sample board. */
export function useBoardData(): BoardData | null {
  return useContext(BoardDataContext);
}

/** One section's live view when it loaded, otherwise `null` (the sample board, or a live section that is empty or failed). */
export function useLive<K extends SectionKey>(section: K): ViewOf<K> | null {
  const v = useContext(BoardDataContext)?.[section];
  return v?.status === "ok" ? (v.data as ViewOf<K>) : null;
}

type Need = { section: SectionKey; has: (data: never) => boolean } | null;
const need = <K extends SectionKey>(section: K, has: (data: ViewOf<K>) => boolean): Need => ({ section, has: has as (data: never) => boolean });

const companies = need("mentions", (d) => d.snapshot.companies.length > 0);

/**
 * What each widget reads in live mode, and when it has something to show. `null`: no live source yet, so it says so
 * instead of showing sample data. A section the server leaves empty (subreddits, page types, opportunities, most of SEO)
 * shows "No data yet", never zeros dressed as data.
 */
const LIVE_NEEDS: Record<WidgetId, Need> = {
  kpis: companies,
  landscape: companies,
  visibility: companies,
  share: companies,
  "sov-leaderboard": companies,
  "sentiment-by-model": companies,
  "prompt-visibility": need("mentions", (d) => d.prompts.length > 0),
  sentiment: need("answers", (d) => d.answers.length > 0),
  responses: need("answers", (d) => d.answers.length > 0),
  "sentiment-quotes": need("answers", (d) => d.answers.some((a) => a.sentiment === "positive" || a.sentiment === "negative")),
  citations: need("sources", (d) => d.domains.length > 0),
  "citation-categories": need("sources", (d) => d.categoryTrend.length > 0),
  "citation-page-types": need("sources", (d) => d.pageTypes.length > 0 && d.pageTypeTrend.length > 0),
  "citation-urls": need("sources", (d) => d.urls.length > 0),
  "citation-changes": need("sources", (d) => Object.values(d.whatsChanged).some((list) => list.length > 0)),
  "content-gaps": need("sources", (d) => d.contentGaps.length > 0),
  opportunities: need("sources", (d) => d.opportunities.items.length > 0),
  "citation-reddit": need("sources", (d) => d.subreddits.length > 0),
  fanout: need("searches", (d) => d.stats.totalRuns > 0),
  "fanout-prompts": need("searches", (d) => d.prompts.length > 0),
  "top-queries": need("searches", (d) => d.topQueries.length > 0),
  "query-words": need("searches", (d) => d.wordChanges.added.length > 0 || d.wordChanges.dropped.length > 0),
  seo: need("seo", (d) => d.traffic.length > 0 || d.coverage?.gsc != null),
  "seo-devices": need("seo", (d) => d.devices.length > 0),
  "seo-countries": need("seo", (d) => d.countries.length > 0),
  keywords: need("seo", (d) => d.keywords.length > 0),
  pages: need("seo", (d) => d.pages.length > 0),
  technical: need("seo", (d) => d.technical.length > 0),
  backlinks: need("seo", (d) => d.backlinks.length > 0),
  cross: need("seo", (d) => d.crossChannel.length > 0),
  emerging: null,
  "competitor-changes": null,
  "won-lost": null,
  "persona-cards": null,
};

const SECTION_LINK: Record<SectionKey, { label: string; href: string }> = {
  mentions: { label: "Open Mentions", href: "/dashboard/mentions" },
  answers: { label: "Open Answers", href: "/dashboard/answers" },
  sources: { label: "Open Sources", href: "/dashboard/sources" },
  searches: { label: "Open Searches", href: "/dashboard/searches" },
  seo: { label: "Open SEO", href: "/dashboard/seo" },
};

const PENDING = {
  no_runs: { title: "First run pending", hint: "This widget fills in after the first check has run." },
  no_data: { title: "No data yet", hint: "Nothing has been found for this widget so far." },
};

const NOT_LIVE_HINT = "This widget does not read your project's data yet.";

/** Live mode only: a widget shows its data, or an honest empty, pending or error state. With no provider (sample board) it renders as before. */
export function LiveGate({ id, children }: { id: WidgetId; children: ReactNode }) {
  const board = useBoardData();
  if (!board) return <>{children}</>;
  const n = LIVE_NEEDS[id];
  if (!n) return <NoEvidenceCard title="Not live yet" hint={NOT_LIVE_HINT} />;
  const value: Sourced<unknown> = board[n.section];
  const shown = value.status === "ok" && !n.has(value.data as never) ? ({ status: "empty", mode: "live", reason: "no_data" } as const) : value;
  return (
    <div className="h-full min-h-0 min-w-0 overflow-auto">
      <SourcedState value={shown} emptyTitles={PENDING} emptyActions={{ no_data: SECTION_LINK[n.section] }}>
        {() => children}
      </SourcedState>
    </div>
  );
}

/** The weekly digest has no live source yet (monitor alerts are not on the board): say so, never the sample week. */
export function LiveDigestPending() {
  return (
    <section aria-labelledby="digest-heading" className="min-w-0 max-w-full rounded-xl border border-slate-200 bg-white p-4">
      <h2 id="digest-heading" className="text-base font-semibold">
        This week
      </h2>
      <NoEvidenceCard title="Not live yet" hint="Changes on watched pages show here once monitoring reads your project." />
    </section>
  );
}
