import { robotsAllows } from "../brief/robots";
import type { FetchResult } from "../brief/fetch";
import type { CrawlerRow } from "../traffic/classify";
import { AI_CRAWLERS, type CrawlerPurpose } from "../traffic/sources";
import type { CrawlIssue } from "./types";

/**
 * AI crawler audit, pure parts. Reuses the A14 bot list (AI_CRAWLERS) and robotsAllows; adds the robots-only
 * Google-Extended token (Google's crawlers page calls it a robots.txt token with no user agent of its own, so it never shows in a log).
 * No model, no network, no page text kept.
 */
export type AiAccessBot = { bot: string; token: string; vendor: string; purpose: CrawlerPurpose; /** Help text for the owner: a fact to weigh, never a ranking claim. */ note?: string };

export const AI_ACCESS_BOTS: readonly AiAccessBot[] = [
  ...AI_CRAWLERS.map((c) => ({ bot: c.bot, token: c.token, vendor: c.vendor, purpose: c.purpose })),
  { bot: "Google-Extended", token: "google-extended", vendor: "Google", purpose: "training", note: "Also controls grounding in Gemini Apps and Vertex AI." }, // class stays "training": Google says the token does not affect Google Search
];

/** The help note for a bot, when it has one. Looked up by name so rows read back from storage get it too. */
export const botNote = (bot: string): string | undefined => AI_ACCESS_BOTS.find((b) => b.bot === bot)?.note;

/** Help text for robots_txt_unreachable (RFC 9309 section 2.3.1.4). */
export const ROBOTS_UNREACHABLE_HELP = "Crawlers that follow RFC 9309 treat a 5xx robots.txt as blocking the whole site.";

export type AiBotAccess = { bot: string; vendor: string; purpose: CrawlerPurpose; state: "allowed" | "blocked" | "partial"; pagesBlocked: number; pagesChecked: number };
/**
 * robots.txt state per RFC 9309: a 2xx is `found`; any 4xx except 429 is `missing` (the crawler may access everything, so every bot is allowed);
 * a 429, a 5xx or a network failure is `error` (the crawler must assume complete disallow, and for us it is unknown): never reported as allowed, so no bot rows are made for it.
 */
export type RobotsState = "found" | "missing" | "error";
export type LlmsResult = { state: "present" | "missing" | "blocked" | "error"; bytes?: number; hasH1?: boolean; /** Set with state "missing" when a 200 answer was an HTML page, not a file. */ reason?: "soft_404" };
export type AiAccess = { robots: RobotsState; bots: AiBotAccess[]; llms: LlmsResult };

/** Runs robotsAllows for every bot on "/" and on each path (de-duplicated). An empty robots text allows everything. */
export function auditAiAccess(robotsTxt: string, paths: readonly string[], bots: readonly AiAccessBot[] = AI_ACCESS_BOTS): AiBotAccess[] {
  const checked = [...new Set(["/", ...paths])];
  return bots.map((b) => {
    const pagesBlocked = checked.filter((p) => !robotsAllows(robotsTxt, b.token, p)).length;
    const state = pagesBlocked === 0 ? "allowed" : pagesBlocked === checked.length ? "blocked" : "partial";
    return { bot: b.bot, vendor: b.vendor, purpose: b.purpose, state, pagesBlocked, pagesChecked: checked.length };
  });
}

/** llms.txt per llmstxt.org: the H1 is the only required section. Only the size and the H1 flag are kept, never the text. */
export function llmsResult(res: FetchResult, contentType = ""): LlmsResult {
  // Many sites answer 200 with an HTML "not found" page: that is no llms.txt.
  if (res.ok && (contentType.toLowerCase().includes("text/html") || /^(<!doctype|<html)/i.test(res.html.trim()))) return { state: "missing", reason: "soft_404" };
  if (res.ok) return { state: "present", bytes: Buffer.byteLength(res.html), hasH1: /^# \S/m.test(res.html) };
  if (res.reason === "robots_disallowed") return { state: "blocked" };
  if (res.reason === "http_error" && (res.status === 404 || res.status === 410)) return { state: "missing" };
  return { state: "error" };
}

/**
 * Issues from the audit. An unreadable robots.txt (429, 5xx, network failure) is a warning with the status or failure reason as detail: RFC 9309 crawlers then assume the site is fully disallowed. Blocking a training bot is the site owner's choice, so only search and user-fetch bots raise a warning.
 * llms.txt missing is info: no vendor has confirmed it reads the file, so it is never worded as a ranking factor.
 */
export function aiAccessIssues(a: AiAccess, origin: string, robotsDetail?: string): CrawlIssue[] {
  const out: CrawlIssue[] = [];
  if (a.robots === "error") out.push({ kind: "robots_txt_unreachable", severity: "warning", pageUrl: origin, ...(robotsDetail ? { detail: robotsDetail } : {}) });
  for (const b of a.bots) if ((b.purpose === "search" || b.purpose === "user-fetch") && b.state !== "allowed") out.push({ kind: "ai_search_bot_blocked", severity: "warning", pageUrl: origin, detail: b.bot });
  if (a.llms.state === "missing") out.push({ kind: "llms_txt_missing", severity: "info", pageUrl: origin });
  return out;
}

export type BotEvidence = { bot: string; claimed: number; verified: number; daysSeen: number; lastDay?: string; blockedButCrawling: boolean };
export type CrawlEvidence = { noLogData: boolean; bots: BotEvidence[] };

/**
 * Log counts per bot, computed on read. A day with zero hits stores no row, so no rows means "no log data", never "no visits".
 * blocked_but_crawling counts verified hits only, because claimed hits can be spoofed.
 */
export function crawlEvidence(rows: readonly CrawlerRow[], access: readonly AiBotAccess[]): CrawlEvidence {
  if (rows.length === 0) return { noLogData: true, bots: [] };
  return {
    noLogData: false,
    bots: access.map((a) => {
      const mine = rows.filter((r) => r.name === a.bot);
      const days = [...new Set(mine.map((r) => r.day))].sort();
      const verified = mine.reduce((n, r) => n + r.verified, 0);
      return {
        bot: a.bot, claimed: mine.reduce((n, r) => n + r.claimed, 0), verified, daysSeen: days.length,
        ...(days.length ? { lastDay: days[days.length - 1] } : {}), blockedButCrawling: a.state !== "allowed" && verified > 0,
      };
    }),
  };
}
