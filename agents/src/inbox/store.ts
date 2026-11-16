import type pg from "pg";
import { GatePayload, ITEM_TTL_MS, newInboxId, type InboxItem, type InboxStatus } from "./schema";

export type OpenItem = GatePayload & { projectId: string; runKind: string; runId: string; now: Date };
export interface InboxStore {
  /** Idempotent per (project, run kind, run id, gate): opening the same wait twice returns the first item. */
  open(i: OpenItem): Promise<{ id: string; created: boolean }>;
  list(projectId: string, status?: InboxStatus): Promise<InboxItem[]>;
  get(projectId: string, id: string): Promise<InboxItem | undefined>;
  /** Moves an OPEN item to a decision. False when it was not open (decided already, expired): the caller must stop. */
  decide(projectId: string, id: string, status: Extract<InboxStatus, "approved" | "declined" | "cancelled">, by: string, now: Date): Promise<boolean>;
  /** Puts a decided item back to open when its follow-up failed, so the person can try again. */
  reopen(projectId: string, id: string): Promise<void>;
  /** Closes every open item whose time is up and returns them, so the caller can cancel what they wait for. */
  expireDue(now: Date): Promise<InboxItem[]>;
}

export function memoryInboxStore(): InboxStore {
  const items = new Map<string, InboxItem>();
  const key = (p: string, id: string) => `${p}\0${id}`;
  return {
    async open(i) {
      const parsed = GatePayload.parse({ gate: i.gate, detail: i.detail, resume: i.resume });
      for (const x of items.values()) if (x.projectId === i.projectId && x.runKind === i.runKind && x.runId === i.runId && x.gate === i.gate) return { id: x.id, created: false };
      const id = newInboxId();
      items.set(key(i.projectId, id), { ...parsed, id, projectId: i.projectId, status: "open", runKind: i.runKind, runId: i.runId, createdAt: i.now, expiresAt: new Date(i.now.getTime() + ITEM_TTL_MS) });
      return { id, created: true };
    },
    async list(p, status) { return [...items.values()].filter((x) => x.projectId === p && (!status || x.status === status)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map((x) => ({ ...x })); },
    async get(p, id) { const x = items.get(key(p, id)); return x && { ...x }; },
    async decide(p, id, status, by, now) {
      const x = items.get(key(p, id));
      if (!x || x.status !== "open") return false;
      Object.assign(x, { status, decidedBy: by, decidedAt: now });
      return true;
    },
    async reopen(p, id) { const x = items.get(key(p, id)); if (x) { x.status = "open"; delete x.decidedAt; delete x.decidedBy; } },
    async expireDue(now) {
      const due = [...items.values()].filter((x) => x.status === "open" && x.expiresAt <= now);
      for (const x of due) { x.status = "expired"; x.decidedAt = now; }
      return due.map((x) => ({ ...x }));
    },
  };
}

const toItem = (x: any): InboxItem => ({ id: x.id, projectId: x.project_id, gate: x.gate, detail: x.detail, resume: x.resume, status: x.status, runKind: x.run_kind, runId: x.run_id, createdAt: x.created_at, expiresAt: x.expires_at, ...(x.decided_at ? { decidedAt: x.decided_at } : {}), ...(x.decided_by ? { decidedBy: x.decided_by } : {}) });

export function pgInboxStore(pool: pg.Pool): InboxStore {
  return {
    async open(i) {
      const parsed = GatePayload.parse({ gate: i.gate, detail: i.detail, resume: i.resume });
      const id = newInboxId();
      const r = await pool.query("INSERT INTO app.inbox_items (id, project_id, gate, detail, resume, run_kind, run_id, created_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (project_id, run_kind, run_id, gate) DO NOTHING RETURNING id",
        [id, i.projectId, parsed.gate, JSON.stringify(parsed.detail), JSON.stringify(parsed.resume), i.runKind, i.runId, i.now, new Date(i.now.getTime() + ITEM_TTL_MS)]);
      if (r.rows[0]) return { id, created: true };
      return { id: (await pool.query("SELECT id FROM app.inbox_items WHERE project_id = $1 AND run_kind = $2 AND run_id = $3 AND gate = $4", [i.projectId, i.runKind, i.runId, parsed.gate])).rows[0].id, created: false };
    },
    async list(p, status) { return (await pool.query(`SELECT * FROM app.inbox_items WHERE project_id = $1${status ? " AND status = $2" : ""} ORDER BY created_at LIMIT 200`, status ? [p, status] : [p])).rows.map(toItem); },
    async get(p, id) { const r = await pool.query("SELECT * FROM app.inbox_items WHERE project_id = $1 AND id = $2", [p, id]); return r.rows[0] ? toItem(r.rows[0]) : undefined; },
    async decide(p, id, status, by, now) { return ((await pool.query("UPDATE app.inbox_items SET status = $3, decided_by = $4, decided_at = $5 WHERE project_id = $1 AND id = $2 AND status = 'open'", [p, id, status, by, now])).rowCount ?? 0) === 1; },
    async reopen(p, id) { await pool.query("UPDATE app.inbox_items SET status = 'open', decided_at = NULL, decided_by = NULL WHERE project_id = $1 AND id = $2", [p, id]); },
    async expireDue(now) { return (await pool.query("UPDATE app.inbox_items SET status = 'expired', decided_at = $1 WHERE status = 'open' AND expires_at <= $1 RETURNING *", [now])).rows.map(toItem); },
  };
}
