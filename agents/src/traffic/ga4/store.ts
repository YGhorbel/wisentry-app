import type { ReferralRow } from "../classify";

/** Daily AI referral counts per project. Counts only: no source host, no user, no session. Every method is scoped by project id. */
export interface Ga4Store {
  /** Replace every row of the project between the two days (inclusive) with `rows`, so a refresh corrects late data. */
  replaceWindow(projectId: string, startDate: string, endDate: string, rows: readonly ReferralRow[]): Promise<void>;
  list(projectId: string, startDate: string, endDate: string): Promise<ReferralRow[]>;
  /** When the project's window was last pulled (ISO time) and which window, for the daily skip. */
  lastPull(projectId: string): Promise<{ pulledAt: string; startDate: string; endDate: string } | undefined>;
  recordPull(projectId: string, startDate: string, endDate: string, pulledAt: string): Promise<void>;
}

export function checkProjectId(projectId: string): void {
  if (projectId.length < 1 || projectId.length > 200) throw new Error("invalid project id");
}

const order = (a: ReferralRow, b: ReferralRow) => a.day.localeCompare(b.day) || a.path.localeCompare(b.path) || a.name.localeCompare(b.name);

export function memGa4Store(): Ga4Store {
  const byProject = new Map<string, ReferralRow[]>();
  const pulls = new Map<string, { pulledAt: string; startDate: string; endDate: string }>();
  return {
    async lastPull(projectId) { checkProjectId(projectId); return pulls.get(projectId); },
    async recordPull(projectId, startDate, endDate, pulledAt) { checkProjectId(projectId); pulls.set(projectId, { pulledAt, startDate, endDate }); },
    async replaceWindow(projectId, startDate, endDate, rows) {
      checkProjectId(projectId);
      const kept = (byProject.get(projectId) ?? []).filter((r) => r.day < startDate || r.day > endDate);
      byProject.set(projectId, [...kept, ...rows.map((r) => ({ ...r }))]);
    },
    async list(projectId, startDate, endDate) {
      checkProjectId(projectId);
      return (byProject.get(projectId) ?? []).filter((r) => r.day >= startDate && r.day <= endDate).map((r) => ({ ...r })).sort(order);
    },
  };
}
