/**
 * Dashboard data contract for the three GTM features (DC1): AI crawler audit, prompt research, page watch.
 * Types only, safe to import from client components. Shapes mirror the agents routes
 * (GET /seo/ai-access, GET /seo/prompt-research, GET /page-watches); a source fills them.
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
/** Recent page changes are not here: they arrive as `competitor_event` alerts on the existing monitor contract. */
export type PageWatchView = { watches: PageWatchRow[] };
