import { parseArgs } from "node:util";
import { z } from "zod";
import { crawlSite, type CrawlDeps } from "./crawl";
import { checkProjectId, type CrawlStore } from "./store";
import { crawlInput, type Severity } from "./types";

export type CrawlRunArgs = { projectId: string; startUrl: string; pageCap: number; throttleMs: number };
export type CrawlRunOutcome = { runId: string; origin: string; pages: number; capped: boolean; blockedByRobots: number; counts: Record<Severity, number> };

const argsSchema = z.object({ projectId: z.string().min(1).max(200), ...crawlInput.shape });

/** Parse `--project <id> --site <url> [--cap n] [--throttle-ms n]`. Returns undefined on anything invalid (the script prints usage). */
export function parseCrawlArgs(argv: string[]): CrawlRunArgs | undefined {
  try {
    const { values } = parseArgs({ args: argv, options: { project: { type: "string" }, site: { type: "string" }, cap: { type: "string" }, "throttle-ms": { type: "string" } } });
    const parsed = argsSchema.safeParse({
      projectId: values.project,
      startUrl: values.site,
      ...(values.cap !== undefined ? { pageCap: Number(values.cap) } : {}),
      ...(values["throttle-ms"] !== undefined ? { throttleMs: Number(values["throttle-ms"]) } : {}),
    });
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Crawl one site (robots.txt read once per host, see crawlSite), save it under the project and return counts only: no URLs or page text. */
export async function runCrawl(args: CrawlRunArgs & { store: CrawlStore; deps: CrawlDeps }): Promise<CrawlRunOutcome> {
  checkProjectId(args.projectId);
  const crawl = await crawlSite({ startUrl: args.startUrl, pageCap: args.pageCap, throttleMs: args.throttleMs }, args.deps);
  const runId = await args.store.save(args.projectId, crawl);
  return { runId, origin: crawl.origin, pages: crawl.pages.length, capped: crawl.capped, blockedByRobots: crawl.blockedByRobots, counts: crawl.counts };
}
