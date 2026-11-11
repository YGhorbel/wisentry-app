/** Dashboard load log: ids, counts, durations and status words only. Never text, names or numbers from a customer's data. */
export const ALLOWED_LOG_KEYS = ["projectId", "section", "status", "ms", "count", "code"] as const;
type Key = (typeof ALLOWED_LOG_KEYS)[number];
export type DashLogFields = { projectId: string; section: string; status: string; ms: number; count?: number; code?: string };

export function logDash(event: "dash_load", fields: DashLogFields): void {
  const safe: Record<string, unknown> = { event };
  for (const k of ALLOWED_LOG_KEYS) {
    const v = (fields as Record<Key, unknown>)[k];
    if (v !== undefined) safe[k] = v;
  }
  console.info(JSON.stringify(safe));
}
