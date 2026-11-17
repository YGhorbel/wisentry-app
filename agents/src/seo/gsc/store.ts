import type { SearchRow, SitemapInfo, UrlInspection } from "./client";

export const GSC_PULL_ID_RE = /^gsc_[a-z0-9]{20}$/;
export function newGscPullId(): string {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "gsc_";
  for (let i = 0; i < 20; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

/** One pull from Search Console: what the property showed for a date range. */
export type GscPull = {
  siteUrl: string; startDate: string; endDate: string; pulledAt: string;
  queries: SearchRow[]; pages: SearchRow[]; sitemaps: SitemapInfo[]; inspections: UrlInspection[];
};
export type StoredGscPull = { id: string; projectId: string; pull: GscPull };

/** Every method is scoped by project id. */
export interface GscStore {
  save(projectId: string, pull: GscPull): Promise<string>;
  latest(projectId: string): Promise<StoredGscPull | undefined>;
}

export function checkProjectId(projectId: string): void {
  if (projectId.length < 1 || projectId.length > 200) throw new Error("invalid project id");
}

export function memGscStore(): GscStore {
  const rows: StoredGscPull[] = [];
  return {
    async save(projectId, pull) {
      checkProjectId(projectId);
      const id = newGscPullId();
      rows.push({ id, projectId, pull: structuredClone(pull) });
      return id;
    },
    async latest(projectId) {
      return rows.filter((r) => r.projectId === projectId).sort((a, b) => b.pull.pulledAt.localeCompare(a.pull.pulledAt))[0];
    },
  };
}
