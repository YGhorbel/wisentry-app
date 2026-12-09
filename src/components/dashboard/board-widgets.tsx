"use client";

import type { WidgetId } from "@/lib/dashboard/widget-registry";
import { LiveGate } from "./board-data";
import {
  CitationChangesWidget,
  CitationCategoriesWidget,
  CitationPageTypesWidget,
  CitationRedditWidget,
  CitationUrlsWidget,
  CitationsWidget,
  ContentGapsWidget,
  OpportunitiesWidget,
} from "./board-widgets-sources";
import { FanoutPromptsWidget, FanoutWidget, QueryWordsWidget, TopQueriesWidget } from "./board-widgets-searches";
import { CrossWidget, EmergingWidget, KpisWidget } from "./board-widgets-overview";
import {
  LandscapeWidget,
  PromptVisibilityWidget,
  ShareWidget,
  SovLeaderboardWidget,
  VisibilityWidget,
} from "./board-widgets-mentions";
import { ResponsesWidget, SentimentByModelWidget, SentimentQuotesWidget, SentimentWidget } from "./board-widgets-answers";
import {
  BacklinksWidget,
  KeywordsWidget,
  PagesWidget,
  SeoCountriesWidget,
  SeoDevicesWidget,
  SeoWidget,
  TechnicalWidget,
} from "./board-widgets-seo";
import { CompetitorChangesWidget } from "./competitor-changes";
import { PersonaCardsWidget } from "./persona-cards";
import { WonLostWidget } from "./won-lost";

/** Live mode: the founder's own data, or an honest empty or pending state (LiveGate). Sample mode: unchanged. */
export function BoardWidget({ id }: { id: WidgetId }) {
  return (
    <LiveGate id={id}>
      <WidgetBody id={id} />
    </LiveGate>
  );
}

function WidgetBody({ id }: { id: WidgetId }) {
  switch (id) {
    case "kpis":
      return <KpisWidget />;
    case "landscape":
      return <LandscapeWidget />;
    case "visibility":
      return <VisibilityWidget />;
    case "share":
      return <ShareWidget />;
    case "prompt-visibility":
      return <PromptVisibilityWidget />;
    case "sov-leaderboard":
      return <SovLeaderboardWidget />;
    case "sentiment":
      return <SentimentWidget />;
    case "sentiment-by-model":
      return <SentimentByModelWidget />;
    case "responses":
      return <ResponsesWidget />;
    case "sentiment-quotes":
      return <SentimentQuotesWidget />;
    case "citations":
      return <CitationsWidget />;
    case "citation-categories":
      return <CitationCategoriesWidget />;
    case "citation-page-types":
      return <CitationPageTypesWidget />;
    case "citation-urls":
      return <CitationUrlsWidget />;
    case "citation-changes":
      return <CitationChangesWidget />;
    case "content-gaps":
      return <ContentGapsWidget />;
    case "opportunities":
      return <OpportunitiesWidget />;
    case "citation-reddit":
      return <CitationRedditWidget />;
    case "fanout":
      return <FanoutWidget />;
    case "fanout-prompts":
      return <FanoutPromptsWidget />;
    case "top-queries":
      return <TopQueriesWidget />;
    case "query-words":
      return <QueryWordsWidget />;
    case "seo":
      return <SeoWidget />;
    case "seo-devices":
      return <SeoDevicesWidget />;
    case "seo-countries":
      return <SeoCountriesWidget />;
    case "keywords":
      return <KeywordsWidget />;
    case "pages":
      return <PagesWidget />;
    case "technical":
      return <TechnicalWidget />;
    case "backlinks":
      return <BacklinksWidget />;
    case "cross":
      return <CrossWidget />;
    case "emerging":
      return <EmergingWidget />;
    case "competitor-changes":
      return <CompetitorChangesWidget />;
    case "won-lost":
      return <WonLostWidget />;
    case "persona-cards":
      return <PersonaCardsWidget />;
    default: {
      const _exhaustive: never = id;
      return _exhaustive;
    }
  }
}
