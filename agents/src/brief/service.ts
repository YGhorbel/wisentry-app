import pg from "pg";
import { BriefSchema, type Brief } from "./schema";

/** Storage seam: in-memory for tests, Postgres for real. Versions are append-only. */
export interface BriefStore {
  latestVersion(projectId: string): Promise<number>;
  insert(brief: Brief): Promise<void>;
  get(projectId: string, version: number): Promise<Brief | null>;
}

export type BriefService = ReturnType<typeof createBriefService>;

export function createBriefService(store: BriefStore) {
  return {
    async appendVersion(draft: Brief): Promise<Brief> {
      const version = (await store.latestVersion(draft.projectId)) + 1;
      const brief = BriefSchema.parse({ ...draft, version });
      await store.insert(brief);
      return brief;
    },
    async latest(projectId: string): Promise<Brief | null> {
      const v = await store.latestVersion(projectId);
      return v === 0 ? null : store.get(projectId, v);
    },
    get: (projectId: string, version: number) => store.get(projectId, version),
  };
}

export function memoryBriefStore(): BriefStore {
  const rows: Brief[] = [];
  return {
    async latestVersion(projectId) {
      return Math.max(0, ...rows.filter((r) => r.projectId === projectId).map((r) => r.version));
    },
    async insert(b) {
      rows.push(structuredClone(b));
    },
    async get(projectId, version) {
      const r = rows.find((x) => x.projectId === projectId && x.version === version);
      return r ? structuredClone(r) : null;
    },
  };
}

/** Postgres store. The unique (project_id, version) index makes concurrent appends fail loudly instead of overwriting. */
export function pgBriefStore(pool: pg.Pool): BriefStore {
  return {
    async latestVersion(projectId) {
      const r = await pool.query("SELECT COALESCE(MAX(version), 0) AS v FROM app.briefs WHERE project_id = $1", [projectId]);
      return Number(r.rows[0].v);
    },
    async insert(b) {
      await pool.query("INSERT INTO app.briefs (project_id, version, content, created_by) VALUES ($1, $2, $3, $4)", [b.projectId, b.version, JSON.stringify(b), b.createdBy]);
    },
    async get(projectId, version) {
      const r = await pool.query("SELECT content FROM app.briefs WHERE project_id = $1 AND version = $2", [projectId, version]);
      return r.rows[0] ? BriefSchema.parse(r.rows[0].content) : null;
    },
  };
}
