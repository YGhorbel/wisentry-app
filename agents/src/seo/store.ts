import type { SiteCrawl, Severity } from "./types";

export const CRAWL_RUN_ID_RE = /^crawl_[a-z0-9]{20}$/;
export function newCrawlRunId(): string {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "crawl_";
  for (let i = 0; i < 20; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

/** One saved crawl with its pages and issues. */
export type StoredCrawl = { id: string; projectId: string; crawl: SiteCrawl };
/** The dashboard's list row: counts only. */
export type CrawlRunSummary = { id: string; projectId: string; origin: string; finishedAt: string; pages: number; counts: Record<Severity, number> };

/** Every method is scoped by project id. */
export interface CrawlStore {
  save(projectId: string, crawl: SiteCrawl): Promise<string>;
  latest(projectId: string): Promise<StoredCrawl | undefined>;
  /** Newest first. */
  list(projectId: string, limit?: number): Promise<CrawlRunSummary[]>;
}

export function checkProjectId(projectId: string): void {
  if (projectId.length < 1 || projectId.length > 200) throw new Error("invalid project id");
}

export function memCrawlStore(): CrawlStore {
  const rows: StoredCrawl[] = [];
  const newestFirst = (projectId: string) => rows.filter((r) => r.projectId === projectId).sort((a, b) => b.crawl.finishedAt.localeCompare(a.crawl.finishedAt));
  return {
    async save(projectId, crawl) {
      checkProjectId(projectId);
      const id = newCrawlRunId();
      rows.push({ id, projectId, crawl: structuredClone(crawl) });
      return id;
    },
    async latest(projectId) {
      return newestFirst(projectId)[0];
    },
    async list(projectId, limit = 20) {
      return newestFirst(projectId).slice(0, limit).map((r) => ({ id: r.id, projectId, origin: r.crawl.origin, finishedAt: r.crawl.finishedAt, pages: r.crawl.pages.length, counts: r.crawl.counts }));
    },
  };
}
