import type pg from "pg";
import { randomSuffix } from "../listener/post";

/** One watched competitor page. The page text lives in the ledger (a source row); this row holds ids, a hash and a status. */
export type WatchStatus = "active" | "js_shell" | "fetch_failed";
export type PageWatch = {
  id: string; projectId: string; entityId: string; url: string; status: WatchStatus;
  lastCheckedAt?: string; lastTextHash?: string; lastSourceId?: string; lastTruncated?: boolean;
};
export type WatchState = Pick<PageWatch, "status" | "lastCheckedAt" | "lastTextHash" | "lastSourceId" | "lastTruncated">;
export const WATCH_ID_RE = /^pw_[a-z0-9]{20}$/;
export const newWatchId = (): string => `pw_${randomSuffix()}`;

export interface PageWatchStore {
  /** Stores a watch. A second watch of the same (project, url) is refused (created = false). */
  add(w: PageWatch & { now: Date }): Promise<{ created: boolean }>;
  list(projectId: string): Promise<PageWatch[]>;
  count(projectId: string): Promise<number>;
  /** True when a watch was removed. Other projects' ids are never touched. */
  remove(projectId: string, id: string): Promise<boolean>;
  /** Replaces the state columns of a watch. */
  setState(projectId: string, id: string, s: WatchState): Promise<void>;
}

export function memoryPageWatchStore(): PageWatchStore {
  const rows: PageWatch[] = [];
  return {
    async add({ now: _n, ...w }) {
      if (rows.some((x) => x.projectId === w.projectId && x.url === w.url)) return { created: false };
      rows.push({ ...w }); return { created: true };
    },
    async list(p) { return rows.filter((x) => x.projectId === p).map((x) => ({ ...x })); },
    async count(p) { return rows.filter((x) => x.projectId === p).length; },
    async remove(p, id) { const i = rows.findIndex((x) => x.projectId === p && x.id === id); if (i < 0) return false; rows.splice(i, 1); return true; },
    async setState(p, id, s) {
      const w = rows.find((x) => x.projectId === p && x.id === id); if (!w) return;
      delete w.lastCheckedAt; delete w.lastTextHash; delete w.lastSourceId; delete w.lastTruncated;
      Object.assign(w, s);
    },
  };
}

export function pgPageWatchStore(pool: pg.Pool): PageWatchStore {
  const toWatch = (x: any): PageWatch => ({
    id: x.id, projectId: x.project_id, entityId: x.entity_id, url: x.url, status: x.status,
    ...(x.last_checked_at ? { lastCheckedAt: new Date(x.last_checked_at).toISOString() } : {}),
    ...(x.last_text_hash ? { lastTextHash: x.last_text_hash } : {}),
    ...(x.last_source_id ? { lastSourceId: x.last_source_id } : {}),
    ...(x.last_truncated !== null && x.last_truncated !== undefined ? { lastTruncated: x.last_truncated } : {}),
  });
  return {
    async add(w) {
      const r = await pool.query(
        "INSERT INTO app.page_watches (id, project_id, entity_id, url, status, created_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (project_id, url) DO NOTHING RETURNING id",
        [w.id, w.projectId, w.entityId, w.url, w.status, w.now],
      );
      return { created: !!r.rows[0] };
    },
    async list(p) { return (await pool.query("SELECT * FROM app.page_watches WHERE project_id = $1 ORDER BY created_at, id", [p])).rows.map(toWatch); },
    async count(p) { return Number((await pool.query("SELECT count(*)::int AS n FROM app.page_watches WHERE project_id = $1", [p])).rows[0].n); },
    async remove(p, id) { return ((await pool.query("DELETE FROM app.page_watches WHERE project_id = $1 AND id = $2", [p, id])).rowCount ?? 0) > 0; },
    async setState(p, id, s) {
      await pool.query(
        "UPDATE app.page_watches SET status = $3, last_checked_at = $4, last_text_hash = $5, last_source_id = $6, last_truncated = $7 WHERE project_id = $1 AND id = $2",
        [p, id, s.status, s.lastCheckedAt ?? null, s.lastTextHash ?? null, s.lastSourceId ?? null, s.lastTruncated ?? null],
      );
    },
  };
}
