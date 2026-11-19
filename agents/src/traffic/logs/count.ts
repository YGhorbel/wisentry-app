import { classifyCrawler, ipInRanges, type CrawlerRow } from "../classify";
import { createLineParser, readLines, type LogFormatChoice } from "./parse";
import type { RangeMap } from "./ranges";

export type CountStats = { lines: number; parsed: number; malformed: number; aiHits: number };
export type CountResult = {
  /** One row per day, path and bot. */
  rows: CrawlerRow[];
  /** Every day with at least one parsed line, AI or not: the days this upload covers. */
  days: string[];
  stats: CountStats;
};

export type CountOptions = { format: LogFormatChoice; ranges: RangeMap };

/**
 * Stream a log, count AI crawler hits and drop everything else. A hit whose IP is inside its bot's ranges is verified;
 * otherwise (or with no ranges for the bot) it is claimed. The IP, the user agent and the line are never kept.
 */
export async function countLog(source: AsyncIterable<string | Uint8Array>, opts: CountOptions): Promise<CountResult> {
  const parser = createLineParser(opts.format);
  const rows = new Map<string, CrawlerRow>();
  const days = new Set<string>();
  const stats: CountStats = { lines: 0, parsed: 0, malformed: 0, aiHits: 0 };
  for await (const line of readLines(source)) {
    const hit = parser.parse(line);
    if (hit === "skip") continue;
    stats.lines++;
    if (hit === null) {
      stats.malformed++;
      continue;
    }
    stats.parsed++;
    days.add(hit.day);
    const bot = classifyCrawler(hit.userAgent);
    if (!bot) continue;
    stats.aiHits++;
    const verified = ipInRanges(hit.ip, opts.ranges[bot.bot] ?? []);
    const key = `${hit.day}|${hit.path}|${bot.vendor}|${bot.bot}`;
    let row = rows.get(key);
    if (!row) rows.set(key, (row = { day: hit.day, path: hit.path, kind: "crawler", vendor: bot.vendor, name: bot.bot, purpose: bot.purpose, claimed: 0, verified: 0 }));
    if (verified) row.verified++;
    else row.claimed++;
  }
  const sorted = [...rows.values()].sort((a, b) => a.day.localeCompare(b.day) || a.path.localeCompare(b.path) || a.name.localeCompare(b.name));
  return { rows: sorted, days: [...days].sort(), stats };
}
