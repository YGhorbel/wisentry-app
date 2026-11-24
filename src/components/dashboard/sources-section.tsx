"use client";

import {
  CITATION_CATEGORIES,
  CITATION_CONTENT_GAPS,
  CITATION_DOMAINS,
  CITATION_GOOGLE_SHOPPING,
  CITATION_PAGE_TYPES,
  CITATION_SUBREDDITS,
  CITATION_URLS,
  CITATION_WHATS_CHANGED,
  OPPORTUNITIES,
  citationCategoryTrend,
  citationPageTypeTrend,
  citationTrend,
} from "@/lib/dashboard/content";
import type { Sourced, SourcesView } from "@/lib/dashboard/source/types";
import { CitationsView } from "./citations-view";
import { OpportunitiesView } from "./opportunities-view";
import { SectionFrame } from "./section-frame";

/** Shown when the page passes no `sources` (no server load): the built-in sample, labelled SAMPLE. */
const SAMPLE_SOURCES: Sourced<SourcesView> = {
  status: "ok",
  mode: "sample",
  isSample: true,
  asOf: new Date(0).toISOString(),
  data: {
    domains: CITATION_DOMAINS,
    urls: CITATION_URLS,
    categories: CITATION_CATEGORIES,
    pageTypes: CITATION_PAGE_TYPES,
    whatsChanged: CITATION_WHATS_CHANGED,
    contentGaps: CITATION_CONTENT_GAPS,
    subreddits: CITATION_SUBREDDITS,
    googleShopping: CITATION_GOOGLE_SHOPPING,
    opportunities: OPPORTUNITIES,
    trend: citationTrend(30),
    categoryTrend: citationCategoryTrend(30),
    pageTypeTrend: citationPageTypeTrend(30),
  },
};

/** `sources` comes from the server load. Without it the tab shows its built-in sample. */
export function SourcesSection({ sources = SAMPLE_SOURCES }: { sources?: Sourced<SourcesView> } = {}) {
  return (
    <SectionFrame section="sources">
      {({ tab, promptId }) =>
        tab === "opportunities" ? (
          <OpportunitiesView
            embedded={true}
            promptId={promptId}
            {...(sources.status === "ok" ? { opportunities: sources.data.opportunities } : {})}
            {...(sources.status === "error" ? { unavailable: "error" as const } : {})}
            {...(sources.status === "empty" ? { opportunities: { citationTotal: 0, summary: [], items: [] } } : {})}
            isSample={sources.status === "ok" && sources.isSample}
          />
        ) : (
          <CitationsView value={sources} embedded={true} promptId={promptId} isSample={sources.status === "ok" && sources.isSample} />
        )
      }
    </SectionFrame>
  );
}
