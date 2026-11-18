import type { BingRow, BingSitemap, LinkCountRow } from "./client";

export const BING_PULL_ID_RE = /^bing_[a-z0-9]{20}$/;
export function newBingPullId(): string {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "bing_";
  for (let i = 0; i < 20; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

/** One pull from Bing Webmaster Tools: what the site showed for a date range. */
export type BingPull = { siteUrl: string; startDate: string; endDate: string; pulledAt: string; queries: BingRow[]; pages: BingRow[]; sitemaps: BingSitemap[]; linkCounts?: LinkCountRow[] };
export type StoredBingPull = { id: string; projectId: string; pull: BingPull };

/** Every method is scoped by project id. */
export interface BingStore {
  save(projectId: string, pull: BingPull): Promise<string>;
  latest(projectId: string): Promise<StoredBingPull | undefined>;
}

export function checkProjectId(projectId: string): void {
  if (projectId.length < 1 || projectId.length > 200) throw new Error("invalid project id");
}

export function memBingStore(): BingStore {
  const rows: StoredBingPull[] = [];
  return {
    async save(projectId, pull) {
      checkProjectId(projectId);
      const id = newBingPullId();
      rows.push({ id, projectId, pull: structuredClone(pull) });
      return id;
    },
    async latest(projectId) {
      return rows.filter((r) => r.projectId === projectId).sort((a, b) => b.pull.pulledAt.localeCompare(a.pull.pulledAt))[0];
    },
  };
}
