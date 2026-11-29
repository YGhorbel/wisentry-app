import type pg from "pg";
import { CLASS_PACKS, classOrNull, type BusinessClass } from "../registry/classes";

export type ConsentKind = "privacy";
/** Who set the class (0041): the migration backfill, the founder's first confirm, or a later change. The model never sets it. */
export type ClassEventSource = "backfill" | "founder_confirmed" | "founder_changed";
export type ClassEvent = { from: BusinessClass | null; to: BusinessClass; source: ClassEventSource; packVersion: number; at: Date };
export type ProjectSite = { siteUrl?: string; gscProperty?: string };
export interface ProjectStore {
  /** The stored site and Search Console property (fields undefined when unset or the project is unknown). */
  site(projectId: string): Promise<ProjectSite>;
  /** Sets the given fields (null clears one). Returns false when the project does not exist. */
  setSite(projectId: string, patch: { siteUrl?: string | null; gscProperty?: string | null }): Promise<boolean>;
  owner(projectId: string): Promise<string | undefined>;
  /** The stored business class, read through `classOrNull`: null when not confirmed yet or the project is unknown (C3 fails closed on null). */
  businessClass(projectId: string): Promise<BusinessClass | null>;
  /**
   * Sets the one class of the project and writes one `project_class_events` row, also when the class does not change. Throws
   * "unknown business class" (without the value) for anything else. Returns null when the project does not exist, and the old class otherwise.
   */
  setClass(projectId: string, cls: BusinessClass, now: Date): Promise<{ from: BusinessClass | null; to: BusinessClass } | null>;
  /** The project's class events, oldest first. */
  classEvents(projectId: string): Promise<ClassEvent[]>;
  /** Creates the project for this owner when it does not exist. Returns the owner after the call (the winner of a race). */
  claim(projectId: string, userId: string): Promise<string>;
  grantConsent(userId: string, kind: ConsentKind, version: string, now: Date): Promise<void>;
  withdrawConsent(userId: string, kind: ConsentKind, now: Date): Promise<void>;
  hasConsent(userId: string, kind: ConsentKind, version: string): Promise<boolean>;
}

/** A class to store: a known class, or the boundary error. */
function knownClass(cls: unknown): BusinessClass {
  const c = classOrNull(cls);
  if (c === null) throw new Error("unknown business class");
  return c;
}

/**
 * One statement, so the class and its event land together. `old` locks the row and reads the class before the update (every part of the
 * statement sees the same snapshot); no row means an unknown project, and then nothing is updated or logged.
 */
const SET_CLASS_SQL = `WITH old AS (SELECT business_class FROM app.projects WHERE id = $1 FOR UPDATE),
  upd AS (UPDATE app.projects SET business_class = $2 WHERE id = $1 AND EXISTS (SELECT 1 FROM old) RETURNING id)
  INSERT INTO app.project_class_events (project_id, from_class, to_class, source, pack_version, at)
    SELECT upd.id, old.business_class, $2, CASE WHEN old.business_class IS NULL THEN 'founder_confirmed' ELSE 'founder_changed' END, $3, $4 FROM old, upd
  RETURNING from_class`;

export function memoryProjectStore(): ProjectStore {
  const owners = new Map<string, string>();
  const sites = new Map<string, ProjectSite>();
  const consents = new Map<string, { withdrawn: boolean }>();
  const classes = new Map<string, BusinessClass>();
  const events = new Map<string, ClassEvent[]>();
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
    async businessClass(p) { return classOrNull(classes.get(p)); },
    async setClass(p, cls, now) {
      const to = knownClass(cls);
      if (!owners.has(p)) return null;
      const from = classes.get(p) ?? null;
      classes.set(p, to);
      events.set(p, [...(events.get(p) ?? []), { from, to, source: from === null ? "founder_confirmed" : "founder_changed", packVersion: CLASS_PACKS[to].version, at: now }]);
      return { from, to };
    },
    async classEvents(p) { return (events.get(p) ?? []).map((e) => ({ ...e })); },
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
    async businessClass(p) {
      const r = await pool.query("SELECT business_class FROM app.projects WHERE id = $1", [p]);
      return classOrNull(r.rows[0]?.business_class);
    },
    async setClass(p, cls, now) {
      const to = knownClass(cls);
      const r = await pool.query(SET_CLASS_SQL, [p, to, CLASS_PACKS[to].version, now]);
      return r.rows[0] ? { from: classOrNull(r.rows[0].from_class), to } : null;
    },
    async classEvents(p) {
      const r = await pool.query("SELECT from_class, to_class, source, pack_version, at FROM app.project_class_events WHERE project_id = $1 ORDER BY at, id", [p]);
      return r.rows.map((x) => ({ from: classOrNull(x.from_class), to: knownClass(x.to_class), source: x.source as ClassEventSource, packVersion: x.pack_version, at: x.at }));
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
