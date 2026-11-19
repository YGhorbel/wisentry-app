import { z } from "zod";
import { countLog, type CountOptions, type CountStats } from "./count";
import { checkProjectId, type CrawlerStore } from "./store";

export const IngestOptionsSchema = z.object({
  format: z.enum(["auto", "common", "combined", "cloudfront"]),
  ranges: z.record(z.string(), z.array(z.string())),
});

/** Counts only. Safe to return to a caller and to log. */
export type IngestResult = { stats: CountStats; days: string[]; rowsWritten: number };

/** Parse and count an uploaded log, then replace the project's counts for every day the upload covers. */
export async function ingestLog(
  store: CrawlerStore,
  projectId: string,
  source: AsyncIterable<string | Uint8Array>,
  opts: CountOptions,
): Promise<IngestResult> {
  checkProjectId(projectId);
  const parsed = IngestOptionsSchema.parse(opts);
  const { rows, days, stats } = await countLog(source, parsed);
  if (days.length > 0) await store.replaceDays(projectId, days, rows);
  return { stats, days, rowsWritten: rows.length };
}
