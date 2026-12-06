import pg from "pg";
import { RecordSchema, newRecord, type OnboardingRecord } from "./schema";

/** Raised when another turn saved first. The gateway answers 409 "a turn is already running". */
export class StaleRecordError extends Error {
  constructor() { super("onboarding record changed"); this.name = "StaleRecordError"; }
}

export interface OnboardingStore {
  get(projectId: string): Promise<OnboardingRecord | null>;
  /** Creates the record on first use. */
  getOrCreate(projectId: string, threadId: string): Promise<OnboardingRecord>;
  /** Optimistic save: succeeds only if the stored `rev` equals `next.rev - 1`. */
  save(next: OnboardingRecord): Promise<void>;
}

export function memoryOnboardingStore(): OnboardingStore {
  const rows = new Map<string, OnboardingRecord>();
  return {
    async get(id) { const r = rows.get(id); return r ? structuredClone(r) : null; },
    async getOrCreate(id, thread) {
      if (!rows.has(id)) rows.set(id, newRecord(id, thread));
      return structuredClone(rows.get(id)!);
    },
    async save(next) {
      const cur = rows.get(next.projectId);
      if (!cur || cur.rev !== next.rev - 1) throw new StaleRecordError();
      rows.set(next.projectId, structuredClone(next));
    },
  };
}

const STATE_KEYS = ["asked", "offTopic", "fallbacks", "injectionBlocks", "inventedAttempts", "siteRead", "siteConfirmAsked", "linkAsked", "continueOffered", "classConfirmAsked", "classGate", "lastPlan"] as const;

export function pgOnboardingStore(pool: pg.Pool): OnboardingStore {
  const fromRow = (r: Record<string, unknown>): OnboardingRecord =>
    RecordSchema.parse({
      projectId: r.project_id, threadId: r.thread_id, rev: r.rev, status: r.status, turns: r.turns, inputTokens: r.input_tokens, outputTokens: r.output_tokens,
      finalBriefVersion: r.final_brief_version ?? undefined, ...(r.state as object),
    });
  return {
    async get(id) {
      const r = await pool.query("SELECT * FROM app.onboardings WHERE project_id = $1", [id]);
      return r.rows[0] ? fromRow(r.rows[0]) : null;
    },
    async getOrCreate(id, thread) {
      const empty = newRecord(id, thread);
      const state = Object.fromEntries(STATE_KEYS.map((k) => [k, empty[k]]));
      await pool.query("INSERT INTO app.onboardings (project_id, thread_id, state) VALUES ($1, $2, $3) ON CONFLICT (project_id) DO NOTHING", [id, thread, JSON.stringify(state)]);
      const r = await pool.query("SELECT * FROM app.onboardings WHERE project_id = $1", [id]);
      return fromRow(r.rows[0]);
    },
    async save(n) {
      const state = Object.fromEntries(STATE_KEYS.map((k) => [k, n[k]]));
      const r = await pool.query(
        `UPDATE app.onboardings SET rev = $2, status = $3, turns = $4, input_tokens = $5, output_tokens = $6, state = $7, final_brief_version = $8, updated_at = now()
         WHERE project_id = $1 AND rev = $9`,
        [n.projectId, n.rev, n.status, n.turns, n.inputTokens, n.outputTokens, JSON.stringify(state), n.finalBriefVersion ?? null, n.rev - 1],
      );
      if (r.rowCount !== 1) throw new StaleRecordError();
    },
  };
}
