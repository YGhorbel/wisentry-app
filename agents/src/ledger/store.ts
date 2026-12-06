import { createHash } from "node:crypto";
import type pg from "pg";
import { checkVector, EmbedSpaceSchema, parseSpace, sameSpace, vectorColumn, type EmbedSpace } from "./space";
import { ClaimSchema, EVIDENCE_ID_RE, EvidenceRecordSchema, SourceDocSchema, newEvidenceId, type Claim, type EvidenceRecord, type Kind, type SourceDoc } from "./schema";

/** Most ids one lookup will take. A caller with more is misbehaving (the schema already caps a claim at 20). */
export const MAX_LOOKUP_IDS = 500;

export type NewEvidence = {
  projectId: string; sourceId: string; quote: string; kind: Kind; confidence: number;
  language?: string; publishedAt?: string; counterOf?: string;
};
export type StoredClaim = Claim & { runId: string; projectId: string };
export type PendingEmbedding = { id: string; projectId: string; text: string; contentHash: string };

/** Every method is scoped by project id. An id that exists in another project is simply unknown. */
export interface LedgerStore {
  /** Idempotent per (project, text hash): a duplicate returns the stored source. */
  addSource(s: SourceDoc): Promise<SourceDoc>;
  getSources(projectId: string, ids: string[]): Promise<Map<string, SourceDoc>>;
  /** Finds the quote in the stored source text to fix its span; refuses a quote that is not there. Idempotent per content hash. */
  addEvidence(e: NewEvidence): Promise<EvidenceRecord>;
  getEvidence(projectId: string, ids: string[]): Promise<Map<string, EvidenceRecord>>;
  /** The subset of `ids` that exist in this project. Malformed ids are never looked up. */
  knownIds(projectId: string, ids: string[]): Promise<Set<string>>;
  saveClaims(projectId: string, runId: string, claims: Claim[]): Promise<void>;
  getClaims(projectId: string, runId: string): Promise<Claim[]>;
  /**
   * Rows to embed, oldest first. With a space: rows with no vector in that space (a row stored by another embedder is listed, so a mode switch
   * re-embeds it). Without: rows with no vector at all. Pass a project id to see only that project's rows (a run must never wait on or spend over another project's).
   */
  pendingEmbeddings(limit: number, projectId?: string, space?: EmbedSpace): Promise<PendingEmbedding[]>;
  /** Stores the vector with its space and drops any vector of another space the row had: a row holds one vector, never two. */
  setEmbedding(projectId: string, evidenceId: string, vector: number[], space: EmbedSpace): Promise<void>;
  /** Every vector read names its space and sees only rows stored in it: vectors of two embedders are never compared. */
  nearest(projectId: string, vector: number[], k: number, space: EmbedSpace): Promise<{ id: string; score: number }[]>;
  /** Filtered read for the insight tools. With a vector (and its space): cosine order over rows of that space; without: newest published first. Filters are exact and project-scoped. */
  searchEvidence(projectId: string, q: EvidenceQuery): Promise<{ id: string; score?: number }[]>;
  /** Neighbours of a stored row by its own stored vector, among rows of the same space (no vector leaves the store). Excludes the row; unknown or unembedded id gives []. */
  nearestToEvidence(projectId: string, evidenceId: string, k: number): Promise<{ id: string; score: number }[]>;
  /** Stored vectors, in `space`, of some evidence rows of this project (the monitor averages them into a theme centre). Unknown, other-project, unembedded and other-space ids are absent. */
  getVectors(projectId: string, ids: string[], space: EmbedSpace): Promise<Map<string, number[]>>;
}

/** `space` is required with `vector`: the store refuses a vector query that does not say which embedder made the query vector. */
export type EvidenceQuery = { vector?: number[]; space?: EmbedSpace; k: number; language?: string; from?: string; to?: string; kinds?: Kind[] };
export const MAX_SEARCH_K = 150;
const clampK = (k: number, max: number): number => (Number.isFinite(k) ? Math.max(1, Math.min(Math.floor(k), max)) : 1);
function checkDate(v: string | undefined): void {
  if (v !== undefined && Number.isNaN(Date.parse(v))) throw new Error("invalid date in evidence query");
}

export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");
/** One row per (source, quote text). Whitespace differences do not make a new row. */
export const evidenceHash = (sourceId: string, quote: string): string => sha256(`${sourceId}\0${quote.replace(/\s+/g, " ").trim()}`);

function capIds(ids: string[]): void {
  if (ids.length > MAX_LOOKUP_IDS) throw new Error(`too many ids in one lookup (${ids.length})`);
}
function wellFormed(ids: string[]): string[] {
  capIds(ids);
  return [...new Set(ids.filter((i) => typeof i === "string" && EVIDENCE_ID_RE.test(i)))];
}
/** Checks a vector against its (parsed) space and returns the space. */
function checked(v: number[], space: EmbedSpace | undefined): EmbedSpace {
  if (!space) throw new Error("a vector query needs the space of its vector");
  const s = parseSpace(space);
  checkVector(v, s);
  return s;
}
/** The vector query to answer, if any: a vector always comes with its space. */
function queryVector(q: EvidenceQuery): { v: number[]; space: EmbedSpace } | undefined {
  if (!q.vector) return undefined;
  return { v: q.vector, space: checked(q.vector, q.space) };
}
const cosine = (a: number[], b: number[]): number => {
  let d = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; }
  return x && y ? d / Math.sqrt(x * y) : 0;
};

function buildEvidence(src: SourceDoc, e: NewEvidence): EvidenceRecord {
  const start = src.text.indexOf(e.quote);
  if (start < 0) throw new Error("quote is not in the source text");
  return EvidenceRecordSchema.parse({
    id: newEvidenceId(), projectId: e.projectId, sourceId: e.sourceId, quote: e.quote,
    spanStart: start, spanEnd: start + e.quote.length, kind: e.kind, language: e.language ?? src.language,
    publishedAt: e.publishedAt ?? src.publishedAt, confidence: e.confidence, counterOf: e.counterOf,
    contentHash: evidenceHash(e.sourceId, e.quote),
  });
}

export function memoryLedgerStore(): LedgerStore {
  const sources = new Map<string, SourceDoc>();
  const evidence = new Map<string, EvidenceRecord>();
  const vectors = new Map<string, { v: number[]; space: EmbedSpace }>();
  const claims = new Map<string, StoredClaim>();
  const inSpace = (projectId: string, space: EmbedSpace) =>
    [...vectors.entries()].filter(([id, x]) => sameSpace(x.space, space) && evidence.get(id)?.projectId === projectId);
  return {
    async addSource(s) {
      const parsed = SourceDocSchema.parse(s);
      for (const x of sources.values()) if (x.projectId === parsed.projectId && x.textHash === parsed.textHash) return x;
      sources.set(parsed.id, parsed);
      return parsed;
    },
    async getSources(projectId, ids) {
      capIds(ids);
      return new Map(ids.flatMap((i) => { const s = sources.get(i); return s && s.projectId === projectId ? [[i, s] as const] : []; }));
    },
    async addEvidence(e) {
      const src = sources.get(e.sourceId);
      if (!src || src.projectId !== e.projectId) throw new Error("source not found in this project");
      const rec = buildEvidence(src, e);
      for (const x of evidence.values()) if (x.projectId === rec.projectId && x.contentHash === rec.contentHash) return x;
      if (rec.counterOf && evidence.get(rec.counterOf)?.projectId !== rec.projectId) throw new Error("counter evidence not found in this project");
      evidence.set(rec.id, rec);
      return rec;
    },
    async getEvidence(projectId, ids) {
      return new Map(wellFormed(ids).flatMap((i) => { const e = evidence.get(i); return e && e.projectId === projectId ? [[i, e] as const] : []; }));
    },
    async knownIds(projectId, ids) {
      return new Set(wellFormed(ids).filter((i) => evidence.get(i)?.projectId === projectId));
    },
    async saveClaims(projectId, runId, cs) {
      for (const c of cs) {
        const prev = claims.get(c.id);
        if (prev && prev.projectId !== projectId) throw new Error("claim id belongs to another project");
        if (prev && prev.runId !== runId) throw new Error("claim id belongs to another run");
        claims.set(c.id, { ...c, runId, projectId });
      }
    },
    async getClaims(projectId, runId) {
      return [...claims.values()].filter((c) => c.projectId === projectId && c.runId === runId).map(({ runId: _r, projectId: _p, ...c }) => c);
    },
    async pendingEmbeddings(limit, projectId, space) {
      const done = (id: string): boolean => { const x = vectors.get(id); return !!x && (!space || sameSpace(x.space, space)); };
      return [...evidence.values()].filter((e) => !done(e.id) && (projectId === undefined || e.projectId === projectId)).slice(0, limit).map((e) => ({ id: e.id, projectId: e.projectId, text: e.quote, contentHash: e.contentHash }));
    },
    async setEmbedding(projectId, evidenceId, vector, space) {
      const s = checked(vector, space);
      if (evidence.get(evidenceId)?.projectId !== projectId) throw new Error("evidence not found in this project");
      vectors.set(evidenceId, { v: vector, space: s });
    },
    async nearest(projectId, vector, k, space) {
      const s = checked(vector, space);
      return inSpace(projectId, s)
        .map(([id, { v }]) => ({ id, score: cosine(vector, v) }))
        .sort((a, b) => b.score - a.score).slice(0, k);
    },
    async searchEvidence(projectId, q) {
      const qv = queryVector(q);
      checkDate(q.from); checkDate(q.to);
      const from = q.from ? Date.parse(q.from) : undefined, to = q.to ? Date.parse(q.to) : undefined;
      const rows = [...evidence.values()].filter((e) => {
        if (e.projectId !== projectId) return false;
        if (q.language && e.language !== q.language) return false;
        if (q.kinds && !q.kinds.includes(e.kind)) return false;
        if (from !== undefined || to !== undefined) {
          const t = e.publishedAt ? Date.parse(e.publishedAt) : NaN;
          if (Number.isNaN(t) || (from !== undefined && t < from) || (to !== undefined && t > to)) return false;
        }
        if (!qv) return true;
        const x = vectors.get(e.id);
        return !!x && sameSpace(x.space, qv.space);
      });
      const k = clampK(q.k, MAX_SEARCH_K);
      if (qv) {
        return rows.map((e) => ({ id: e.id, score: cosine(qv.v, vectors.get(e.id)!.v) })).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).slice(0, k);
      }
      const at = (e: EvidenceRecord) => (e.publishedAt ? Date.parse(e.publishedAt) : -Infinity);
      return rows.sort((a, b) => at(b) - at(a) || (a.id < b.id ? -1 : 1)).slice(0, k).map((e) => ({ id: e.id }));
    },
    async nearestToEvidence(projectId, evidenceId, k) {
      const self = evidence.get(evidenceId), mine = vectors.get(evidenceId);
      if (!self || self.projectId !== projectId || !mine) return [];
      return inSpace(projectId, mine.space)
        .filter(([id]) => id !== evidenceId)
        .map(([id, { v }]) => ({ id, score: cosine(mine.v, v) }))
        .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).slice(0, clampK(k, 100));
    },
    async getVectors(projectId, ids, space) {
      const s = parseSpace(space);
      const out = new Map<string, number[]>();
      for (const id of wellFormed(ids)) {
        const v = vectors.get(id);
        if (v && sameSpace(v.space, s) && evidence.get(id)?.projectId === projectId) out.set(id, [...v.v]);
      }
      return out;
    },
  };
}

type EvRow = { id: string; project_id: string; source_id: string; quote: string; span_start: number; span_end: number; kind: Kind; language: string | null; published_at: Date | null; confidence: number; counter_of: string | null; content_hash: string };
const iso = (d: Date | null): string | undefined => (d ? d.toISOString() : undefined);
const toEvidence = (r: EvRow): EvidenceRecord => ({
  id: r.id, projectId: r.project_id, sourceId: r.source_id, quote: r.quote, spanStart: r.span_start, spanEnd: r.span_end, kind: r.kind,
  language: r.language ?? undefined, publishedAt: iso(r.published_at), confidence: r.confidence, counterOf: r.counter_of ?? undefined, contentHash: r.content_hash,
});
const vecLiteral = (v: number[]): string => `[${v.join(",")}]`;

/**
 * SQL for "this row has a vector in that space", with the space's three values bound by `bind`. The column name is one of two literals;
 * `alias` is a table alias written by the caller ("e."), never input.
 */
export function spaceWhere(space: EmbedSpace, bind: (v: unknown) => string, alias: "" | "e." = ""): string {
  return `${alias}embed_model = ${bind(space.model)} AND ${alias}embed_version = ${bind(space.version)} AND ${alias}embed_dims = ${bind(space.dims)} AND ${alias}${vectorColumn(space.dims)} IS NOT NULL`;
}
export const binder = (params: unknown[]) => (v: unknown): string => { params.push(v); return `$${params.length}`; };

/**
 * Runs a nearest-neighbour query with iterative HNSW scans: the index knows nothing about projects or spaces, and without iterative scans a
 * filter can leave fewer than k rows (pgvector 0.8+).
 */
async function scanQuery(pool: pg.Pool, sql: string, params: unknown[]): Promise<{ id: string; score: number }[]> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL hnsw.iterative_scan = strict_order");
    const r = await c.query(sql, params);
    await c.query("COMMIT");
    return r.rows.map((x) => ({ id: x.id as string, score: Number(x.score) }));
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

export function pgLedgerStore(pool: pg.Pool): LedgerStore {
  const getSources: LedgerStore["getSources"] = async (projectId, ids) => {
    capIds(ids); // never truncate silently: a dropped source would look like a missing span and reject a real claim
    const r = await pool.query("SELECT * FROM app.ledger_sources WHERE project_id = $1 AND id = ANY($2::text[])", [projectId, ids]);
    return new Map(r.rows.map((x) => [x.id as string, SourceDocSchema.parse({
      id: x.id, projectId: x.project_id, url: x.url, sourceType: x.source_type, fetchedAt: (x.fetched_at as Date).toISOString(),
      publishedAt: iso(x.published_at), language: x.language ?? undefined, text: x.text, textHash: x.text_hash, threadKey: x.thread_key,
    })]));
  };
  return {
    getSources,
    async addSource(s) {
      const p = SourceDocSchema.parse(s);
      await pool.query(
        `INSERT INTO app.ledger_sources (id, project_id, url, source_type, fetched_at, published_at, language, text, text_hash, thread_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (project_id, text_hash) DO NOTHING`,
        [p.id, p.projectId, p.url, p.sourceType, p.fetchedAt, p.publishedAt ?? null, p.language ?? null, p.text, p.textHash, p.threadKey],
      );
      const r = await pool.query("SELECT id FROM app.ledger_sources WHERE project_id = $1 AND text_hash = $2", [p.projectId, p.textHash]);
      if (!r.rows[0]) throw new Error("source id is already used by another source"); // id clash with a different text hash
      return (await getSources(p.projectId, [r.rows[0].id])).get(r.rows[0].id)!;
    },
    async addEvidence(e) {
      const src = (await getSources(e.projectId, [e.sourceId])).get(e.sourceId);
      if (!src) throw new Error("source not found in this project");
      const rec = buildEvidence(src, e);
      await pool.query(
        `INSERT INTO app.evidence (id, project_id, source_id, quote, span_start, span_end, kind, language, published_at, confidence, counter_of, content_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (project_id, content_hash) DO NOTHING`,
        [rec.id, rec.projectId, rec.sourceId, rec.quote, rec.spanStart, rec.spanEnd, rec.kind, rec.language ?? null, rec.publishedAt ?? null, rec.confidence, rec.counterOf ?? null, rec.contentHash],
      );
      const r = await pool.query("SELECT * FROM app.evidence WHERE project_id = $1 AND content_hash = $2", [rec.projectId, rec.contentHash]);
      if (!r.rows[0]) throw new Error("evidence row missing after insert");
      return toEvidence(r.rows[0]);
    },
    async getEvidence(projectId, ids) {
      const good = wellFormed(ids);
      if (!good.length) return new Map();
      const r = await pool.query("SELECT * FROM app.evidence WHERE project_id = $1 AND id = ANY($2::text[])", [projectId, good]);
      return new Map(r.rows.map((x) => [x.id as string, toEvidence(x)]));
    },
    async knownIds(projectId, ids) {
      const good = wellFormed(ids);
      if (!good.length) return new Set();
      const r = await pool.query("SELECT id FROM app.evidence WHERE project_id = $1 AND id = ANY($2::text[])", [projectId, good]);
      return new Set(r.rows.map((x) => x.id as string));
    },
    async saveClaims(projectId, runId, cs) {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        for (const x of cs) {
          const res = await c.query(
            `INSERT INTO app.claims (id, project_id, run_id, text, claim_type, strength, kind, status, evidence_ids, caveats, reasons, judge)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
             ON CONFLICT (id) DO UPDATE SET text = EXCLUDED.text, claim_type = EXCLUDED.claim_type, strength = EXCLUDED.strength, kind = EXCLUDED.kind, status = EXCLUDED.status, evidence_ids = EXCLUDED.evidence_ids, caveats = EXCLUDED.caveats, reasons = EXCLUDED.reasons, judge = EXCLUDED.judge
             WHERE app.claims.project_id = EXCLUDED.project_id AND app.claims.run_id = EXCLUDED.run_id`,
            [x.id, projectId, runId, x.text, x.claimType, x.strength, x.kind, x.status, JSON.stringify(x.evidenceIds), JSON.stringify(x.caveats), JSON.stringify(x.reasons), x.judge ? JSON.stringify(x.judge) : null],
          );
          if (!res.rowCount) throw new Error("claim id belongs to another project or run");
          await c.query("DELETE FROM app.claim_evidence WHERE project_id = $1 AND claim_id = $2", [projectId, x.id]);
          await c.query(
            `INSERT INTO app.claim_evidence (project_id, claim_id, evidence_id)
             SELECT $1, $2, id FROM app.evidence WHERE project_id = $1 AND id = ANY($3::text[]) ON CONFLICT DO NOTHING`,
            [projectId, x.id, wellFormed(x.evidenceIds)],
          );
        }
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK").catch(() => undefined); // never mask the original error
        throw e;
      } finally {
        c.release();
      }
    },
    async getClaims(projectId, runId) {
      const r = await pool.query("SELECT * FROM app.claims WHERE project_id = $1 AND run_id = $2 ORDER BY created_at, id", [projectId, runId]);
      return r.rows.map((x) => ClaimSchema.parse({
        id: x.id, text: x.text, claimType: x.claim_type, strength: x.strength, kind: x.kind, status: x.status,
        evidenceIds: x.evidence_ids, caveats: x.caveats, reasons: x.reasons, judge: x.judge ?? undefined,
      }));
    },
    async pendingEmbeddings(limit, projectId, space) {
      const params: unknown[] = [Math.max(1, Math.min(limit, 1000)), projectId ?? null];
      // No space: no vector at all. A space: no vector in it (unset, or stored by another embedder: re-embedded, never mixed).
      const todo = space ? `NOT COALESCE((${spaceWhere(parseSpace(space), binder(params))}), false)` :"embedding IS NULL AND embedding_768 IS NULL";
      const r = await pool.query(`SELECT id, project_id, quote, content_hash FROM app.evidence WHERE (${todo}) AND ($2::text IS NULL OR project_id = $2) ORDER BY created_at, id LIMIT $1`, params);
      return r.rows.map((x) => ({ id: x.id, projectId: x.project_id, text: x.quote, contentHash: x.content_hash }));
    },
    async setEmbedding(projectId, evidenceId, vector, space) {
      const s = checked(vector, space);
      const col = vectorColumn(s.dims), other = col === "embedding" ? "embedding_768" : "embedding";
      const r = await pool.query(
        `UPDATE app.evidence SET ${col} = $3::vector, ${other} = NULL, embed_model = $4, embed_version = $5, embed_dims = $6 WHERE project_id = $1 AND id = $2`,
        [projectId, evidenceId, vecLiteral(vector), s.model, s.version, s.dims],
      );
      if (!r.rowCount) throw new Error("evidence not found in this project");
    },
    async nearest(projectId, vector, k, space) {
      const s = checked(vector, space), col = vectorColumn(s.dims);
      const params: unknown[] = [projectId, vecLiteral(vector), Math.max(1, Math.min(k, 100))];
      return scanQuery(pool, `SELECT id, 1 - (${col} <=> $2::vector) AS score FROM app.evidence WHERE project_id = $1 AND ${spaceWhere(s, binder(params))} ORDER BY ${col} <=> $2::vector LIMIT $3`, params);
    },
    async searchEvidence(projectId, q) {
      const qv = queryVector(q);
      checkDate(q.from); checkDate(q.to);
      const params: unknown[] = [projectId];
      const where = ["project_id = $1"];
      const bind = binder(params);
      if (q.language) where.push(`language = ${bind(q.language)}`);
      if (q.kinds?.length) where.push(`kind = ANY(${bind(q.kinds)}::text[])`);
      if (q.from) where.push(`published_at >= ${bind(q.from)}::timestamptz`);
      if (q.to) where.push(`published_at <= ${bind(q.to)}::timestamptz`);
      const k = clampK(q.k, MAX_SEARCH_K);
      if (!qv) {
        const r = await pool.query(`SELECT id FROM app.evidence WHERE ${where.join(" AND ")} ORDER BY published_at DESC NULLS LAST, id LIMIT ${bind(k)}`, params);
        return r.rows.map((x) => ({ id: x.id as string }));
      }
      where.push(spaceWhere(qv.space, bind));
      const col = vectorColumn(qv.space.dims), vp = bind(vecLiteral(qv.v));
      return scanQuery(pool, `SELECT id, 1 - (${col} <=> ${vp}::vector) AS score FROM app.evidence WHERE ${where.join(" AND ")} ORDER BY ${col} <=> ${vp}::vector, id LIMIT ${bind(k)}`, params);
    },
    async nearestToEvidence(projectId, evidenceId, k) {
      if (!EVIDENCE_ID_RE.test(evidenceId)) return [];
      // The row's own vector and space are read first, then compared with a bound literal, so the HNSW index can serve the order (a vector taken from a joined row cannot).
      const own = await pool.query(
        "SELECT COALESCE(embedding::text, embedding_768::text) AS v, embed_model, embed_version, embed_dims FROM app.evidence WHERE project_id = $1 AND id = $2 AND (embedding IS NOT NULL OR embedding_768 IS NOT NULL)",
        [projectId, evidenceId],
      );
      const row = own.rows[0];
      if (!row) return [];
      const parsed = EmbedSpaceSchema.safeParse({ model: row.embed_model, version: row.embed_version, dims: row.embed_dims });
      if (!parsed.success) return []; // a vector without a full identity is never compared
      const col = vectorColumn(parsed.data.dims);
      const params: unknown[] = [projectId, row.v, clampK(k, 100), evidenceId];
      return scanQuery(pool, `SELECT id, 1 - (${col} <=> $2::vector) AS score FROM app.evidence WHERE project_id = $1 AND id <> $4 AND ${spaceWhere(parsed.data, binder(params))} ORDER BY ${col} <=> $2::vector, id LIMIT $3`, params);
    },
    async getVectors(projectId, ids, space) {
      const s = parseSpace(space), ok = wellFormed(ids);
      const out = new Map<string, number[]>();
      if (ok.length === 0) return out;
      const params: unknown[] = [projectId, ok];
      const r = await pool.query(`SELECT id, ${vectorColumn(s.dims)}::text AS v FROM app.evidence WHERE project_id = $1 AND id = ANY($2) AND ${spaceWhere(s, binder(params))}`, params);
      for (const x of r.rows) out.set(x.id as string, JSON.parse(x.v as string) as number[]); // pgvector prints [a,b,c], which is valid JSON
      return out;
    },
  };
}
