import type pg from "pg";

/** A8: whether a project's owner opted out of the digest. Ids and times only. */
export interface DigestPrefStore {
  optedOut(projectId: string): Promise<boolean>;
  /** Idempotent: opting out twice keeps the first time. */
  setOptOut(projectId: string, now: Date): Promise<void>;
}

export function memoryDigestPrefStore(): DigestPrefStore {
  const out = new Map<string, Date>();
  return {
    async optedOut(p) { return out.has(p); },
    async setOptOut(p, now) { if (!out.has(p)) out.set(p, now); },
  };
}

export function pgDigestPrefStore(pool: pg.Pool): DigestPrefStore {
  return {
    async optedOut(p) { return (await pool.query("SELECT 1 FROM app.digest_prefs WHERE project_id = $1 AND opted_out_at IS NOT NULL", [p])).rowCount === 1; },
    async setOptOut(p, now) {
      await pool.query(
        "INSERT INTO app.digest_prefs (project_id, opted_out_at, updated_at) VALUES ($1, $2, $2) ON CONFLICT (project_id) DO UPDATE SET opted_out_at = COALESCE(app.digest_prefs.opted_out_at, EXCLUDED.opted_out_at), updated_at = EXCLUDED.updated_at",
        [p, now],
      );
    },
  };
}
