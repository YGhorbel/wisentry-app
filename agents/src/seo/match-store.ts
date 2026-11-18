import { checkProjectId } from "./gsc/store";
import type { QueryMatch } from "./match";

/** Match results per Search Console pull. Matched and unmatched queries are both stored: nothing is dropped. */
export interface MatchStore {
  /** Replace the rows of one (pull, method). Other methods of the same pull stay. */
  replace(projectId: string, pullId: string, method: string, rows: QueryMatch[]): Promise<void>;
  /** Rows of one (pull, method), ordered by query. */
  list(projectId: string, pullId: string, method: string): Promise<QueryMatch[]>;
}

export function memMatchStore(): MatchStore {
  const data = new Map<string, QueryMatch[]>();
  const key = (p: string, pull: string, method: string) => `${p}\u0000${pull}\u0000${method}`;
  return {
    async replace(projectId, pullId, method, rows) {
      checkProjectId(projectId);
      const seen = new Set<string>();
      data.set(key(projectId, pullId, method), structuredClone(rows).filter((r) => (seen.has(r.query) ? false : (seen.add(r.query), true))));
    },
    async list(projectId, pullId, method) {
      return structuredClone(data.get(key(projectId, pullId, method)) ?? []).sort((a, b) => (a.query < b.query ? -1 : a.query > b.query ? 1 : 0));
    },
  };
}
