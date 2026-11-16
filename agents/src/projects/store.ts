import type pg from "pg";

export type ConsentKind = "privacy";
export interface ProjectStore {
  owner(projectId: string): Promise<string | undefined>;
  /** Creates the project for this owner when it does not exist. Returns the owner after the call (the winner of a race). */
  claim(projectId: string, userId: string): Promise<string>;
  grantConsent(userId: string, kind: ConsentKind, version: string, now: Date): Promise<void>;
  withdrawConsent(userId: string, kind: ConsentKind, now: Date): Promise<void>;
  hasConsent(userId: string, kind: ConsentKind, version: string): Promise<boolean>;
}

export function memoryProjectStore(): ProjectStore {
  const owners = new Map<string, string>();
  const consents = new Map<string, { withdrawn: boolean }>();
  const key = (u: string, k: string, v: string) => `${u}\0${k}\0${v}`;
  return {
    async owner(p) { return owners.get(p); },
    async claim(p, u) { if (!owners.has(p)) owners.set(p, u); return owners.get(p)!; },
    async grantConsent(u, k, v) { consents.set(key(u, k, v), { withdrawn: false }); },
    async withdrawConsent(u, k) { for (const [kk, c] of consents) if (kk.startsWith(`${u}\0${k}\0`)) c.withdrawn = true; },
    async hasConsent(u, k, v) { const c = consents.get(key(u, k, v)); return !!c && !c.withdrawn; },
  };
}

export function pgProjectStore(pool: pg.Pool): ProjectStore {
  return {
    async owner(p) { const r = await pool.query("SELECT owner_user_id FROM app.projects WHERE id = $1", [p]); return r.rows[0]?.owner_user_id; },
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
