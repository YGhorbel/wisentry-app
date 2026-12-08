/**
 * Dashboard data contract for the GTM features (DC1): AI crawler audit, prompt research, page watch, and the competitor change review (#177).
 * Types only, safe to import from client components. Shapes mirror the agents routes
 * (GET /seo/ai-access, GET /seo/prompt-research, GET /page-watches, GET /page-watches/changes); a source fills them.
 */

/** `unknown` means robots.txt could not be read (or the server sent a state we do not know). It is never shown as allowed, and carries no bot rows. */
export type AiRobotsState = "found" | "missing" | "unknown";
export type AiBotPurpose = "training" | "search" | "user-fetch" | "other";
export type AiBotRow = {
  bot: string; vendor: string; purpose: AiBotPurpose;
  state: "allowed" | "blocked" | "partial";
  pagesBlocked: number; pagesChecked: number;
};
export type AiLlmsResult = { state: "present" | "missing" | "blocked" | "error"; bytes?: number; hasH1?: boolean };
export type AiBotEvidence = { bot: string; claimed: number; verified: number; daysSeen: number; lastDay?: string; blockedButCrawling: boolean };
/** `noLogData` true means no log rows exist, which is not the same as "no visits". */
export type AiAccessEvidence = { noLogData: boolean; bots: AiBotEvidence[] };

export type AiAccessView = {
  runId: string;
  origin: string;
  finishedAt: string;
  robots: AiRobotsState;
  bots: AiBotRow[];
  llms: AiLlmsResult;
  /** null when the server has no log data source at all. */
  evidence: AiAccessEvidence | null;
};

export type PromptOrigin = "brief" | "user" | "suggested" | "search_console";
export type PromptResearchRow = {
  rank: number; promptId: string; text: string; source: PromptOrigin; enabled: boolean;
  impressions: number; clicks: number;
  /** `search_console` when at least one query counted toward this prompt; `none` otherwise. */
  signal: "search_console" | "none";
};
export type PromptResearchView = { pullId: string | null; ranked: PromptResearchRow[] };

/** `unknown` is a status this build does not know yet. */
export type PageWatchStatus = "active" | "js_shell" | "fetch_failed" | "unknown";
export type PageWatchRow = {
  id: string; entityId: string; url: string; status: PageWatchStatus;
  lastCheckedAt?: string; truncated?: boolean;
};
/** The watches only. Recent changes on them are in `CompetitorChangesView` (GET /page-watches/changes). */
export type PageWatchView = { watches: PageWatchRow[] };

/** `other` is any page that is not one of the four presets, or a kind this build does not know yet. */
export type CompetitorPageKind = "pricing" | "changelog" | "homepage" | "integrations" | "other";
/** `new_text` is also the fallback for a change type this build does not know yet. */
export type CompetitorChangeType = "price" | "new_text";
/** One suggested reply from a fixed template. Always a draft: nothing sends, posts or emails it. */
export type CompetitorDraft = { templateKey: string; text: string; status: "draft" };
export type CompetitorChangeRow = {
  eventId: string; watchId: string | null; entityId: string; competitor: string;
  page: string; kind: CompetitorPageKind; /** YYYY-MM-DD */ day: string; summary: string; changeType: CompetitorChangeType;
  draft: CompetitorDraft;
  /** The fetched page, the citation. */ sourceUrl: string;
  evidenceIds: string[];
};
/** Newest first, at most 20 rows. */
export type CompetitorChangesView = { days: number; changes: CompetitorChangeRow[] };
