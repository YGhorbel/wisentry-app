import { EMBED_DIM } from "../models";

/**
 * Step J: monitor themes are stable groups of evidence that outlive one insight run. A row holds a centre vector and evidence ids, never text.
 * Every method is scoped by project id; a row of another project is simply absent.
 */
export const MONITOR_THEME_ID_RE = /^mth_[a-z0-9]{20}$/;
export const newMonitorThemeId = (): string => {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (let i = 0; i < 20; i++) s += a[Math.floor(Math.random() * a.length)];
  return `mth_${s}`;
};

export type MonitorTheme = {
  id: string; projectId: string; label?: string; centroid: number[]; size: number;
  firstDay: string; lastDay: string; status: "active" | "retired"; seededFrom?: string;
};
export type MemberRow = { evidenceId: string; day: string; sourceKey: string; sim: number };
export type NewTheme = { projectId: string; label?: string; centroid: number[]; seededFrom?: string };

export interface ThemeStore {
  listActive(projectId: string): Promise<MonitorTheme[]>;
  getTheme(projectId: string, id: string): Promise<MonitorTheme | undefined>;
  /** Evidence ids (of those asked about) that already belong to a theme. */
  assignedIds(projectId: string, ids: string[]): Promise<Set<string>>;
  /** Creates a theme with its first members in one step. Size and the day range come from the members. At least one member is required. */
  createTheme(t: NewTheme, members: MemberRow[]): Promise<string>;
  /** Adds members (an evidence id already in a theme is ignored), stores the new centre, and recomputes size and the last day from the members. */
  extendTheme(projectId: string, themeId: string, members: MemberRow[], centroid: number[]): Promise<void>;
  getMembers(projectId: string, themeId: string): Promise<MemberRow[]>;
  setLabel(projectId: string, themeId: string, label: string): Promise<void>;
}

export function checkCentroid(v: number[]): void {
  if (v.length !== EMBED_DIM) throw new Error(`centroid dimension ${v.length} does not match ${EMBED_DIM}`);
  if (!v.every(Number.isFinite)) throw new Error("centroid has a non-finite value");
}
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export function checkMembers(members: MemberRow[]): void {
  if (members.length === 0) throw new Error("a theme needs at least one member");
  for (const m of members) {
    if (!DAY_RE.test(m.day)) throw new Error("member day must be YYYY-MM-DD");
    if (!m.sourceKey || m.sourceKey.length > 200) throw new Error("member source key is empty or too long");
    if (!Number.isFinite(m.sim)) throw new Error("member similarity is not a number");
  }
}
const range = (ms: MemberRow[]): { first: string; last: string } => {
  const days = ms.map((m) => m.day).sort();
  return { first: days[0]!, last: days[days.length - 1]! };
};

export function memoryThemeStore(): ThemeStore {
  const themes = new Map<string, MonitorTheme>();
  const members = new Map<string, Map<string, MemberRow & { themeId: string }>>(); // project -> evidence id -> row
  const key = (p: string, id: string) => `${p}\0${id}`;
  const mine = (p: string) => (members.get(p) ?? members.set(p, new Map()).get(p)!);
  return {
    async listActive(projectId) { return [...themes.values()].filter((t) => t.projectId === projectId && t.status === "active").sort((a, b) => (a.id < b.id ? -1 : 1)).map((t) => ({ ...t, centroid: [...t.centroid] })); },
    async getTheme(projectId, id) { const t = themes.get(key(projectId, id)); return t && { ...t, centroid: [...t.centroid] }; },
    async assignedIds(projectId, ids) { const m = mine(projectId); return new Set(ids.filter((i) => m.has(i))); },
    async createTheme(t, ms) {
      checkCentroid(t.centroid);
      checkMembers(ms);
      const id = newMonitorThemeId();
      const fresh = ms.filter((m) => !mine(t.projectId).has(m.evidenceId));
      if (fresh.length === 0) throw new Error("every member already belongs to a theme");
      const { first, last } = range(fresh);
      themes.set(key(t.projectId, id), { id, projectId: t.projectId, label: t.label, centroid: [...t.centroid], size: fresh.length, firstDay: first, lastDay: last, status: "active", seededFrom: t.seededFrom });
      for (const m of fresh) mine(t.projectId).set(m.evidenceId, { ...m, themeId: id });
      return id;
    },
    async extendTheme(projectId, themeId, ms, centroid) {
      const t = themes.get(key(projectId, themeId));
      if (!t) throw new Error("theme not found in this project");
      checkCentroid(centroid);
      checkMembers(ms);
      for (const m of ms) if (!mine(projectId).has(m.evidenceId)) mine(projectId).set(m.evidenceId, { ...m, themeId });
      const all = [...mine(projectId).values()].filter((m) => m.themeId === themeId);
      const { first, last } = range(all);
      Object.assign(t, { centroid: [...centroid], size: all.length, firstDay: first, lastDay: last });
    },
    async getMembers(projectId, themeId) {
      return [...mine(projectId).values()].filter((m) => m.themeId === themeId).map(({ themeId: _t, ...m }) => m).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.evidenceId < b.evidenceId ? -1 : 1));
    },
    async setLabel(projectId, themeId, label) {
      const t = themes.get(key(projectId, themeId));
      if (!t) throw new Error("theme not found in this project");
      t.label = label.slice(0, 60);
    },
  };
}
