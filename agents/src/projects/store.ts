import type pg from "pg";

export type ConsentKind = "privacy";
export type ProjectSite = { siteUrl?: string; gscProperty?: string };
export interface ProjectStore {
  /** The stored site and Search Console property (fields undefined when unset or the project is unknown). */
  site(projectId: string): Promise<ProjectSite>;
  /** Sets the given fields (null clears one). Returns false when the project does not exist. */
  setSite(projectId: string, patch: { siteUrl?: string | null; gscProperty?: string | null }): Promise<boolean>;
  owner(projectId: string): Promise<string | undefined>;
  /** Creates the project for this owner when it does not exist. Returns the owner after the call (the winner of a race). */
  claim(projectId: string, userId: string): Promise<string>;
  grantConsent(userId: string, kind: ConsentKind, version: string, now: Date): Promise<void>;
  withdrawConsent(userId: string, kind: ConsentKind, now: Date): Promise<void>;
  hasConsent(userId: string, kind: ConsentKind, version: string): Promise<boolean>;
}

export function memoryProjectStore(): ProjectStore {
  const owners = new Map<string, string>();
  const sites = new Map<string, ProjectSite>();
  const consents = new Map<string, { withdrawn: boolean }>();
  const key = (u: string, k: string, v: string) => `${u}\0${k}\0${v}`;
  return {
    async owner(p) { return owners.get(p); },
    async site(p) { return { ...sites.get(p) }; },
    async setSite(p, patch) {
      if (!owners.has(p)) return false;
      const cur = { ...sites.get(p) };
      if (patch.siteUrl !== undefined) cur.siteUrl = patch.siteUrl ?? undefined;
      if (patch.gscProperty !== undefined) cur.gscProperty = patch.gscProperty ?? undefined;
      sites.set(p, cur);
      return true;
    },
    async claim(p, u) { if (!owners.has(p)) owners.set(p, u); return owners.get(p)!; },
    async grantConsent(u, k, v) { consents.set(key(u, k, v), { withdrawn: false }); },
    async withdrawConsent(u, k) { for (const [kk, c] of consents) if (kk.startsWith(`${u}\0${k}\0`)) c.withdrawn = true; },
    async hasConsent(u, k, v) { const c = consents.get(key(u, k, v)); return !!c && !c.withdrawn; },
  };
}

export function pgProjectStore(pool: pg.Pool): ProjectStore {
  return {
    async owner(p) { const r = await pool.query("SELECT owner_user_id FROM app.projects WHERE id = $1", [p]); return r.rows[0]?.owner_user_id; },
    async site(p) {
      const r = await pool.query("SELECT site_url, gsc_property FROM app.projects WHERE id = $1", [p]);
      return { siteUrl: r.rows[0]?.site_url ?? undefined, gscProperty: r.rows[0]?.gsc_property ?? undefined };
    },
    async setSite(p, patch) {
      const r = await pool.query(
        "UPDATE app.projects SET site_url = CASE WHEN $2::boolean THEN $3::text ELSE site_url END, gsc_property = CASE WHEN $4::boolean THEN $5::text ELSE gsc_property END WHERE id = $1",
        [p, patch.siteUrl !== undefined, patch.siteUrl ?? null, patch.gscProperty !== undefined, patch.gscProperty ?? null],
      );
      return (r.rowCount ?? 0) === 1;
    },
    async claim(p, u) {
      await pool.query("INSERT INTO app.projects (id, owner_user_id) VALUES ($1,$2) ON CONFLICT (id) DO NOTHING", [p, u]);
      return (await pool.query("SELECT owner_user_id FROM app.projects WHERE id = $1", [p])).rows[0].owner_user_id;
    },
    async grantConsent(u, k, v, now) {
      await pool.query("INSERT INTO app.consents (user_id, kind, version, granted_at) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, kind, version) DO UPDATE SET withdrawn_at = NULL, granted_at = EXCLUDED.granted_at", [u, k, v, now]);
    },
    async withdrawConsent(u, k, now) { await pool.query("UPDATE app.consents SET withdrawn_at = $3 WHERE user_id = $1 AND kind = $2 AND withdrawn_at IS NULL", [u, k, now]); },
    async hasConsent(u, k, v) { return (await pool.query("SELECT 1 FROM app.consents WHERE user_id = $1 AND kind = $2 AND version = $3 AND withdrawn_at IS NULL", [u, k, v])).rowCount === 1; },
  };
}
