import type { CrawlerRow } from "../classify";

/** Daily AI crawler counts per project. Counts only: no IP, user agent or raw line. Every method is scoped by project id. */
export interface CrawlerStore {
  /** Delete every row of the project on `days`, then insert `rows`, in one step. */
  replaceDays(projectId: string, days: readonly string[], rows: readonly CrawlerRow[]): Promise<void>;
  list(projectId: string, startDate: string, endDate: string): Promise<CrawlerRow[]>;
}

export function checkProjectId(projectId: string): void {
  if (projectId.length < 1 || projectId.length > 200) throw new Error("invalid project id");
}

const order = (a: CrawlerRow, b: CrawlerRow) => a.day.localeCompare(b.day) || a.path.localeCompare(b.path) || a.name.localeCompare(b.name);

export function memCrawlerStore(): CrawlerStore {
  const byProject = new Map<string, CrawlerRow[]>();
  return {
    async replaceDays(projectId, days, rows) {
      checkProjectId(projectId);
      const set = new Set(days);
      const kept = (byProject.get(projectId) ?? []).filter((r) => !set.has(r.day));
      byProject.set(projectId, [...kept, ...rows.map((r) => ({ ...r }))]);
    },
    async list(projectId, startDate, endDate) {
      checkProjectId(projectId);
      return (byProject.get(projectId) ?? []).filter((r) => r.day >= startDate && r.day <= endDate).map((r) => ({ ...r })).sort(order);
    },
  };
}
