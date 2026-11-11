import type pg from "pg";
import { NEAR_DUP_BITS } from "./dedup";
import { ClassifierOutputSchema, PostSchema, SignalSchema, newRunId, type Post, type Signal } from "./post";
import { MAX_CLASSIFY_ATTEMPTS, MAX_SIGNALS, aggregateDays, type ListenerStore, type RunRecord } from "./store";

const iso = (d: Date | null): string | undefined => (d ? d.toISOString() : undefined);
const toPost = (x: any): Post => PostSchema.parse({
  id: x.id, projectId: x.project_id, source: x.source, externalId: x.external_id, url: x.url, urlHash: x.url_hash, textHash: x.text_hash,
  nearHash: x.near_hash, kind: x.kind, community: x.community ?? undefined, engagement: x.engagement ?? undefined, title: x.title,
  language: x.language, region: x.region ?? undefined, threadType: x.thread_type, postedAt: iso(x.posted_at), ageBasis: x.age_basis,
  firstSeenAt: (x.first_seen_at as Date).toISOString(), ledgerSourceId: x.ledger_source_id ?? undefined,
});
const toRun = (x: any): RunRecord => ({
  id: x.id, projectId: x.project_id, runKey: x.run_key, windowFrom: x.window_from, windowTo: x.window_to, status: x.status, stopReason: x.stop_reason ?? undefined,
  counts: x.counts ?? {}, calls: x.calls, inputTokens: x.input_tokens, outputTokens: x.output_tokens, costUsd: x.cost_usd === null ? null : Number(x.cost_usd),
  quote: x.quote, log: x.log ?? [], startedAt: x.started_at, finishedAt: x.finished_at ?? undefined,
});

export function pgListenerStore(pool: pg.Pool): ListenerStore {
  return {
    async claimRun(r) {
      const lease = new Date(r.now.getTime() + r.leaseMs);
      const ins = await pool.query(
        `INSERT INTO app.listener_runs (id, project_id, run_key, window_from, window_to, status, lease_until, started_at, attempt)
         VALUES ($1,$2,$3,$4,$5,'running',$6,$7,1) ON CONFLICT (project_id, run_key) DO NOTHING RETURNING id`,
        [newRunId(), r.projectId, r.runKey, r.windowFrom, r.windowTo, lease, r.now],
      );
      if (ins.rows[0]) return { kind: "new", runId: ins.rows[0].id, attempt: 1 };
      const take = await pool.query(
        `UPDATE app.listener_runs SET status = 'running', lease_until = $3, finished_at = NULL, attempt = attempt + 1
         WHERE project_id = $1 AND run_key = $2 AND (status = 'failed' OR (status = 'running' AND lease_until < $4)) RETURNING id, attempt`,
        [r.projectId, r.runKey, lease, r.now],
      );
      if (take.rows[0]) return { kind: "resumed", runId: take.rows[0].id, attempt: take.rows[0].attempt };
      const cur = await pool.query("SELECT id, status FROM app.listener_runs WHERE project_id = $1 AND run_key = $2", [r.projectId, r.runKey]);
      if (!cur.rows[0]) throw new Error("run row vanished while claiming");
      return { kind: "duplicate", runId: cur.rows[0].id, status: cur.rows[0].status };
    },
    async renewLease(id, p, attempt, now, leaseMs) {
      const r = await pool.query("UPDATE app.listener_runs SET lease_until = $5 WHERE id = $1 AND project_id = $2 AND attempt = $3 AND status = 'running' AND $4::timestamptz IS NOT NULL", [id, p, attempt, now, new Date(now.getTime() + leaseMs)]);
      return (r.rowCount ?? 0) > 0;
    },
    async lastFinishedWindowEnd(p) {
      const r = await pool.query("SELECT max(window_to) AS t FROM app.listener_runs WHERE project_id = $1 AND status = 'done'", [p]);
      return r.rows[0]?.t ?? undefined;
    },
    async jobDone(p, k) {
      return ((await pool.query("SELECT 1 FROM app.listener_jobs WHERE project_id = $1 AND job_key = $2 AND status = 'done'", [p, k])).rowCount ?? 0) > 0;
    },
    async recordJob(j) {
      await pool.query(
        `INSERT INTO app.listener_jobs (project_id, run_id, job_key, query_hash, source, page, status, new_rows, fetched)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (project_id, job_key) DO UPDATE SET run_id = EXCLUDED.run_id, status = EXCLUDED.status, new_rows = EXCLUDED.new_rows, fetched = EXCLUDED.fetched WHERE app.listener_jobs.status <> 'done'`,
        [j.projectId, j.runId, j.jobKey, j.queryHash, j.source, j.page, j.status, j.newRows, j.fetched],
      );
    },
    async insertPosts(ps) {
      const inserted: Post[] = [];
      let ignored = 0;
      for (const p0 of ps) {
        const p = PostSchema.parse(p0);
        const r = await pool.query(
          `INSERT INTO app.listener_posts (id, project_id, source, external_id, url, url_hash, text_hash, near_hash, kind, community, engagement, title, language, region, thread_type, posted_at, age_basis, first_seen_at, ledger_source_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) ON CONFLICT (project_id, source, external_id) DO NOTHING RETURNING id`,
          [p.id, p.projectId, p.source, p.externalId, p.url, p.urlHash, p.textHash, p.nearHash, p.kind, p.community ?? null, p.engagement ? JSON.stringify(p.engagement) : null, p.title, p.language, p.region ?? null, p.threadType, p.postedAt ?? null, p.ageBasis, p.firstSeenAt, p.ledgerSourceId ?? null],
        );
        if (r.rows[0]) inserted.push(p); else ignored++;
      }
      return { inserted, ignored };
    },
    async knownExternal(p, source, ids) {
      if (!ids.length) return new Set();
      const r = await pool.query("SELECT external_id FROM app.listener_posts WHERE project_id = $1 AND source = $2 AND external_id = ANY($3::text[])", [p, source, ids]);
      return new Set(r.rows.map((x) => x.external_id as string));
    },
    async jobTotals(p, runId) {
      const r = await pool.query("SELECT count(*)::int AS jobs, coalesce(sum(new_rows),0)::int AS new_rows, coalesce(sum(fetched),0)::int AS fetched FROM app.listener_jobs WHERE project_id = $1 AND run_id = $2", [p, runId]);
      return { jobs: r.rows[0].jobs, newRows: r.rows[0].new_rows, fetched: r.rows[0].fetched };
    },
    async unclassifiedPosts(p, limit) {
      const r = await pool.query(
        `SELECT p.* FROM app.listener_posts p LEFT JOIN app.listener_signals s ON s.project_id = p.project_id AND s.post_id = p.id
         WHERE p.project_id = $1 AND s.post_id IS NULL AND p.classify_attempts < $3 ORDER BY p.first_seen_at, p.id LIMIT $2`,
        [p, Math.max(1, Math.min(limit, 1000)), MAX_CLASSIFY_ATTEMPTS],
      );
      return r.rows.map(toPost);
    },
    async findNear(p, urlHash, nearHash) {
      // Exact url first (indexed). The near-duplicate comparison scans the project's posts: fine at this scale, see finding 55 for the banded-hash fix.
      const exact = await pool.query("SELECT 1 FROM app.listener_posts WHERE project_id = $1 AND url_hash = $2 LIMIT 1", [p, urlHash]);
      if (exact.rowCount) return true;
      const r = await pool.query(
        `SELECT 1 FROM app.listener_posts WHERE project_id = $1 AND bit_count((('x' || near_hash)::bit(64)) # (('x' || $2::text)::bit(64))) <= $3 LIMIT 1`,
        [p, nearHash, NEAR_DUP_BITS],
      );
      return (r.rowCount ?? 0) > 0;
    },
    async saveSignal(s: Signal) {
      await pool.query(
        `INSERT INTO app.listener_signals (project_id, post_id, label, intent_strength, fit, reason, model, cache_key, evidence_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (project_id, post_id) DO UPDATE SET label = EXCLUDED.label, intent_strength = EXCLUDED.intent_strength, fit = EXCLUDED.fit, reason = EXCLUDED.reason, model = EXCLUDED.model, cache_key = EXCLUDED.cache_key, evidence_id = EXCLUDED.evidence_id`,
        [s.projectId, s.postId, s.label, s.intentStrength, s.fit, s.reason, s.model, s.cacheKey, s.evidenceId ?? null],
      );
    },
    async signals(p, q) {
      const params: unknown[] = [p];
      const where = ["project_id = $1"];
      if (q.labels?.length) { params.push(q.labels); where.push(`label = ANY($${params.length}::text[])`); }
      if (q.fitOnly) where.push("fit = true");
      if (q.withEvidence) where.push("evidence_id IS NOT NULL");
      params.push(Number.isFinite(q.limit) ? Math.max(1, Math.min(Math.floor(q.limit), MAX_SIGNALS)) : 1);
      const r = await pool.query(`SELECT * FROM app.listener_signals WHERE ${where.join(" AND ")} ORDER BY created_at, post_id LIMIT $${params.length}`, params);
      return r.rows.map((x) => SignalSchema.parse({
        projectId: x.project_id, postId: x.post_id, label: x.label, intentStrength: x.intent_strength, fit: x.fit, reason: x.reason,
        model: x.model, cacheKey: x.cache_key, evidenceId: x.evidence_id ?? undefined,
      }));
    },
    async noteClassifyFailure(p, id) {
      await pool.query("UPDATE app.listener_posts SET classify_attempts = classify_attempts + 1 WHERE project_id = $1 AND id = $2", [p, id]);
    },
    async getPost(p, id) {
      const r = await pool.query("SELECT * FROM app.listener_posts WHERE project_id = $1 AND id = $2", [p, id]);
      return r.rows[0] ? toPost(r.rows[0]) : undefined;
    },
    async getCached(p, k) {
      const r = await pool.query("SELECT output FROM app.classifier_cache WHERE project_id = $1 AND cache_key = $2", [p, k]);
      if (!r.rows[0]) return undefined;
      const parsed = ClassifierOutputSchema.safeParse(r.rows[0].output);
      return parsed.success ? parsed.data : undefined; // a damaged cache row is a miss, not a crash
    },
    async putCached(p, k, model, out) {
      await pool.query("INSERT INTO app.classifier_cache (project_id, cache_key, model, output) VALUES ($1,$2,$3,$4) ON CONFLICT (project_id, cache_key) DO NOTHING", [p, k, model, JSON.stringify(out)]);
    },
    async finishRun(id, p, attempt, f) {
      const r = await pool.query(
        `UPDATE app.listener_runs SET status = $3, stop_reason = $4, counts = $5, calls = $6, input_tokens = $7, output_tokens = $8, cost_usd = $9, quote = $10, log = $11, finished_at = $12
         WHERE id = $1 AND project_id = $2 AND attempt = $13 AND status = 'running'`,
        [id, p, f.status, f.stopReason ?? null, JSON.stringify(f.counts), f.calls, f.inputTokens, f.outputTokens, f.costUsd, JSON.stringify(f.quote ?? null), JSON.stringify(f.log), f.now, attempt],
      );
      if (r.rowCount) return true;
      const exists = await pool.query("SELECT 1 FROM app.listener_runs WHERE id = $1 AND project_id = $2", [id, p]);
      if (!exists.rowCount) throw new Error("run not found in this project");
      return false; // another attempt holds the run

    },
    async getRun(p, id) {
      const r = await pool.query("SELECT * FROM app.listener_runs WHERE project_id = $1 AND id = $2", [p, id]);
      return r.rows[0] ? toRun(r.rows[0]) : undefined;
    },
    async costPerDay(p, from, to) {
      const r = await pool.query("SELECT * FROM app.listener_runs WHERE project_id = $1 AND started_at >= $2 AND started_at < $3", [p, from, to]);
      return aggregateDays(r.rows.map(toRun));
    },
  };
}
