import type pg from "pg";
import { z } from "zod";
import { CROSS_PROJECT_MIN, MinOwners } from "../capability/schema";
import { GatePayload, isPastTime, ITEM_TTL_MS, newInboxId, NO_EXPIRY_GATES, OUTCOME_MIN_OWNERS, outcomeCutoff, type CapabilityOutcome, type InboxItem, type InboxStatus } from "./schema";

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

/** Q3b: one cross-project bucket of capability requests: a topic and the gap type, ids and enums only, never a project or a group. */
export type CapabilityBucket = { topicId: string; gapType: string };
/** Q3: Wisentry's write path for outcomes. Admin only; it returns a fixed enum, never a count, an item or a project id. */
export interface OutcomeStore {
  /**
   * Sets the outcome on every OPEN capability_request in the bucket made before 00:00 UTC of `now`'s day, held by a non-internal owner.
   * Changes nothing and returns `too_few` when those items belong to fewer than OUTCOME_MIN_OWNERS distinct owners.
   */
  setOutcomeForBucket(bucket: CapabilityBucket, outcome: CapabilityOutcome, now: Date): Promise<"applied" | "too_few">;
}
/** A topic bucket with its count of distinct counted owners: ids, an enum and one number, never a project, an owner or an item. */
export type TopicBucket = CapabilityBucket & { owners: number };
/** `since` bounds the requests' creation time from below; the top is always 00:00 UTC of `now`'s day (outcomeCutoff). */
export const TopicWindow = z.strictObject({ since: z.date(), now: z.date() });
export type TopicWindow = z.infer<typeof TopicWindow>;
/** Q3 (`capability-team list --topics`): Wisentry's read of which topics recur across projects. Admin only, no route. */
export interface OutcomeTopicStore {
  /**
   * The buckets of OPEN capability requests made in [since, 00:00 UTC of now), held by counted owners (countsAsOwner), kept only
   * with at least max(minOwners, CROSS_PROJECT_MIN) distinct owners: the items an outcome would count. Ordered by topic, then gap type.
   */
  topicBuckets(window: TopicWindow, minOwners?: number): Promise<TopicBucket[]>;
}
const topicArgs = (window: TopicWindow, minOwners: number) => {
  const w = TopicWindow.parse(window);
  return { since: w.since, cutoff: outcomeCutoff(w.now), min: Math.max(MinOwners.parse(minOwners), CROSS_PROJECT_MIN) };
};
/** Topic id, then gap type, in plain code-unit order: the same as Postgres `COLLATE "C"`. */
const byTopic = (a: CapabilityBucket, b: CapabilityBucket) =>
  a.topicId !== b.topicId ? (a.topicId < b.topicId ? -1 : 1) : a.gapType === b.gapType ? 0 : a.gapType < b.gapType ? -1 : 1;
/**
 * Q3b (#265, arch F5): owners the team itself holds (staff, test accounts) never count toward the threshold and are never written.
 * [PLACEHOLDER: internal owner rule] The founder has not set the rule yet, so the default calls nobody internal.
 */
export type IsInternalOwner = (ownerUserId: string) => boolean;
export const isInternalOwnerDefault: IsInternalOwner = () => false;
/**
 * The one owner rule for every cross-project threshold (outcomes here, capability misses in capability/store-*.ts): a project with
 * no owner never counts, and neither does an internal owner.
 */
export const countsAsOwner = (owner: string | null | undefined, isInternal: IsInternalOwner = isInternalOwnerDefault): owner is string => !!owner && !isInternal(owner);
/** What each outcome does to the item: `seen` keeps it open; the other two close it. All three are recorded as decided by the system. */
const OUTCOME_STATUS: Record<CapabilityOutcome, "open" | "cancelled" | "approved"> = { seen: "open", not_planned: "cancelled", added: "approved" };
const SYSTEM = "system";

/** How a memory store finds owners, the stand-in for the join on app.projects. */
export type MemoryOwnerOptions = {
  /** The owner of a project (app.projects.owner_user_id); null for a project with no row (dev, smoke), which never counts. */
  ownerOf?: (projectId: string) => string | null;
  isInternalOwner?: IsInternalOwner;
};

export function memoryInboxStore(opts: MemoryOwnerOptions = {}): InboxStore & OutcomeStore & OutcomeTopicStore {
  const ownerOf = opts.ownerOf ?? (() => null);
  const isInternal = opts.isInternalOwner ?? isInternalOwnerDefault;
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
    async reopen(p, id) { const x = items.get(key(p, id)); if (x) { x.status = "open"; delete x.decidedAt; delete x.decidedBy; delete x.outcome; delete x.outcomeAt; } },
    async expireDue(now) {
      const due = [...items.values()].filter((x) => x.status === "open" && isPastTime(x, now));
      for (const x of due) { x.status = "expired"; x.decidedAt = now; }
      return due.map((x) => ({ ...x }));
    },
    async setOutcomeForBucket(b, outcome, now) {
      const cutoff = outcomeCutoff(now).getTime();
      const hits: InboxItem[] = [];
      const owners = new Set<string>();
      for (const x of items.values()) {
        if (x.gate !== "capability_request" || x.status !== "open" || x.createdAt.getTime() >= cutoff) continue;
        if (x.detail.topic_id !== b.topicId || x.detail.gap_type !== b.gapType) continue;
        const owner = ownerOf(x.projectId);
        if (!countsAsOwner(owner, isInternal)) continue;
        hits.push(x);
        owners.add(owner);
      }
      if (owners.size < OUTCOME_MIN_OWNERS) return "too_few";
      for (const x of hits) {
        // A repeated outcome keeps its first time, so asking again reveals nothing new.
        const outcomeAt = x.outcome === outcome && x.outcomeAt ? x.outcomeAt : now;
        Object.assign(x, { status: OUTCOME_STATUS[outcome], outcome, outcomeAt, decidedBy: SYSTEM }, outcome === "seen" ? {} : { decidedAt: now });
      }
      return "applied";
    },
    async topicBuckets(window, minOwners = CROSS_PROJECT_MIN) {
      const { since, cutoff, min } = topicArgs(window, minOwners);
      const owners = new Map<string, { bucket: CapabilityBucket; owners: Set<string> }>();
      for (const x of items.values()) {
        if (x.gate !== "capability_request" || x.status !== "open") continue;
        if (x.createdAt.getTime() < since.getTime() || x.createdAt.getTime() >= cutoff.getTime()) continue;
        const owner = ownerOf(x.projectId);
        if (!countsAsOwner(owner, isInternal)) continue;
        const bucket = { topicId: String(x.detail.topic_id), gapType: String(x.detail.gap_type) };
        const k = `${bucket.topicId}\0${bucket.gapType}`;
        const b = owners.get(k) ?? owners.set(k, { bucket, owners: new Set() }).get(k)!;
        b.owners.add(owner);
      }
      return [...owners.values()].filter((b) => b.owners.size >= min).map((b) => ({ ...b.bucket, owners: b.owners.size })).sort(byTopic);
    },
  };
}

const toItem = (x: any): InboxItem => ({ id: x.id, projectId: x.project_id, gate: x.gate, detail: x.detail, resume: x.resume, status: x.status, runKind: x.run_kind, runId: x.run_id, createdAt: x.created_at, expiresAt: x.expires_at, ...(x.decided_at ? { decidedAt: x.decided_at } : {}), ...(x.decided_by ? { decidedBy: x.decided_by } : {}), ...(x.outcome ? { outcome: x.outcome } : {}), ...(x.outcome_at ? { outcomeAt: x.outcome_at } : {}) });
const NO_EXPIRY = [...NO_EXPIRY_GATES];

/** The bucket's items that may count: open requests made before the cut-off, in a project that has an owner (the inner join). */
const BUCKET_ITEMS = `FROM app.inbox_items i JOIN app.projects p ON p.id = i.project_id
  WHERE i.gate = 'capability_request' AND i.status = 'open' AND i.detail->>'topic_id' = $1 AND i.detail->>'gap_type' = $2 AND i.created_at < $3`;

/** The open requests made in [since, cut-off) in a project that has an owner (the inner join), any topic. */
const TOPIC_ITEMS = `FROM app.inbox_items i JOIN app.projects p ON p.id = i.project_id
  WHERE i.gate = 'capability_request' AND i.status = 'open' AND i.created_at >= $1 AND i.created_at < $2`;

export function pgInboxStore(pool: pg.Pool, opts: { isInternalOwner?: IsInternalOwner } = {}): InboxStore & OutcomeStore & OutcomeTopicStore {
  const isInternal = opts.isInternalOwner ?? isInternalOwnerDefault;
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
    async reopen(p, id) { await pool.query("UPDATE app.inbox_items SET status = 'open', decided_at = NULL, decided_by = NULL, outcome = NULL, outcome_at = NULL WHERE project_id = $1 AND id = $2", [p, id]); },
    async expireDue(now) { return (await pool.query("UPDATE app.inbox_items SET status = 'expired', decided_at = $1 WHERE status = 'open' AND expires_at <= $1 AND gate <> ALL($2::text[]) RETURNING *", [now, NO_EXPIRY])).rows.map(toItem); },
    async setOutcomeForBucket(b, outcome, now) {
      const cutoff = outcomeCutoff(now);
      const found = await pool.query(`SELECT DISTINCT p.owner_user_id AS owner ${BUCKET_ITEMS}`, [b.topicId, b.gapType, cutoff]);
      const owners = found.rows.map((r) => r.owner as string | null).filter((o) => countsAsOwner(o, isInternal));
      if (owners.length < OUTCOME_MIN_OWNERS) return "too_few";
      // The UPDATE checks the threshold again in the same statement, so a request withdrawn in between cannot push the bucket under it.
      const r = await pool.query(
        `WITH b AS (SELECT i.id, p.owner_user_id ${BUCKET_ITEMS} AND p.owner_user_id = ANY($4::text[]))
         UPDATE app.inbox_items i SET outcome = $5, outcome_at = CASE WHEN i.outcome IS NOT DISTINCT FROM $5 THEN i.outcome_at ELSE $6 END,
           decided_by = 'system', status = $7${outcome === "seen" ? "" : ", decided_at = $6"}
         FROM b WHERE i.id = b.id AND (SELECT count(DISTINCT owner_user_id) FROM b) >= $8`,
        [b.topicId, b.gapType, cutoff, owners, outcome, now, OUTCOME_STATUS[outcome], OUTCOME_MIN_OWNERS],
      );
      return (r.rowCount ?? 0) > 0 ? "applied" : "too_few";
    },
    async topicBuckets(window, minOwners = CROSS_PROJECT_MIN) {
      const { since, cutoff, min } = topicArgs(window, minOwners);
      // The internal-owner rule is code, so the counted owners are found first (as in setOutcomeForBucket and the miss store's
      // crossProject); the grouped read then counts those owners only and applies the threshold again in SQL.
      const found = await pool.query(`SELECT DISTINCT p.owner_user_id AS owner ${TOPIC_ITEMS}`, [since, cutoff]);
      const owners = found.rows.map((r) => r.owner as string | null).filter((o) => countsAsOwner(o, isInternal));
      if (owners.length < min) return [];
      const q = await pool.query(
        `SELECT topic_id, gap_type, owners FROM (
           SELECT i.detail->>'topic_id' AS topic_id, i.detail->>'gap_type' AS gap_type, count(DISTINCT p.owner_user_id) AS owners
           ${TOPIC_ITEMS} AND p.owner_user_id = ANY($3::text[]) GROUP BY 1, 2 HAVING count(DISTINCT p.owner_user_id) >= $4
         ) t ORDER BY topic_id COLLATE "C", gap_type COLLATE "C"`,
        [since, cutoff, owners, min],
      );
      return q.rows.map((r): TopicBucket => ({ topicId: r.topic_id, gapType: r.gap_type, owners: Number(r.owners) }));
    },
  };
}
