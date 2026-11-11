import type pg from "pg";

/**
 * P5: one lock helper for every scheduled workflow, one holder per (project, workflow).
 * A lease row, not a Postgres session lock: a session lock would pin one pooled connection for a run that lasts minutes.
 * The holder is the run id. An expired lease can be taken over; the old holder's next renew then returns false (stop writing).
 */
export interface Leases {
  acquire(projectId: string, workflow: string, holder: string, ttlMs: number, now?: Date): Promise<boolean>;
  renew(projectId: string, workflow: string, holder: string, ttlMs: number, now?: Date): Promise<boolean>;
  release(projectId: string, workflow: string, holder: string): Promise<void>;
}

export function memoryLeases(): Leases {
  const rows = new Map<string, { holder: string; until: number }>();
  const key = (p: string, w: string) => `${p}\u0000${w}`;
  return {
    async acquire(p, w, holder, ttlMs, now = new Date()) {
      const cur = rows.get(key(p, w));
      if (cur && cur.holder !== holder && cur.until >= now.getTime()) return false;
      rows.set(key(p, w), { holder, until: now.getTime() + ttlMs });
      return true;
    },
    async renew(p, w, holder, ttlMs, now = new Date()) {
      const cur = rows.get(key(p, w));
      if (!cur || cur.holder !== holder) return false;
      rows.set(key(p, w), { holder, until: now.getTime() + ttlMs });
      return true;
    },
    async release(p, w, holder) {
      if (rows.get(key(p, w))?.holder === holder) rows.delete(key(p, w));
    },
  };
}

export function pgLeases(pool: pg.Pool): Leases {
  return {
    async acquire(p, w, holder, ttlMs, now = new Date()) {
      const r = await pool.query(
        `INSERT INTO app.project_leases (project_id, workflow, holder, lease_until) VALUES ($1,$2,$3,$4)
         ON CONFLICT (project_id, workflow) DO UPDATE SET holder = EXCLUDED.holder, lease_until = EXCLUDED.lease_until
         WHERE app.project_leases.holder = EXCLUDED.holder OR app.project_leases.lease_until < $5
         RETURNING holder`,
        [p, w, holder, new Date(now.getTime() + ttlMs), now],
      );
      return (r.rowCount ?? 0) > 0;
    },
    async renew(p, w, holder, ttlMs, now = new Date()) {
      const r = await pool.query("UPDATE app.project_leases SET lease_until = $4 WHERE project_id = $1 AND workflow = $2 AND holder = $3", [p, w, holder, new Date(now.getTime() + ttlMs)]);
      return (r.rowCount ?? 0) > 0;
    },
    async release(p, w, holder) {
      await pool.query("DELETE FROM app.project_leases WHERE project_id = $1 AND workflow = $2 AND holder = $3", [p, w, holder]);
    },
  };
}
