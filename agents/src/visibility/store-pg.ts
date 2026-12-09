import type pg from "pg";
import { STALE_RUN_MS } from "./store-memory";
import type { VisStore } from "./store";
import { DEFAULT_SETTINGS, VisError, newVisRunId, type AnswerRow, type DailyCell, type Entity, type MentionRow, type Prompt, type RunStatus, type Settings, type VisRun } from "./types";

const toSettings = (x: any): Settings => ({ projectId: x.project_id, engines: x.engines, cadence: x.cadence, timezone: x.timezone, maxUsdRun: Number(x.max_usd_run), maxUsdMonth: Number(x.max_usd_month), paused: x.paused, seededBriefVersion: x.seeded_brief_version, crawlPageCap: x.crawl_page_cap ?? null });
const toEntity = (x: any): Entity => ({ id: x.id, projectId: x.project_id, kind: x.kind, name: x.name, domains: x.domains, aliases: x.aliases, entityKey: x.entity_key, source: x.source, enabled: x.enabled });
const toPrompt = (x: any): Prompt => ({ id: x.id, projectId: x.project_id, text: x.text, textHash: x.text_hash, tags: x.tags, systemTags: x.system_tags, source: x.source, enabled: x.enabled, ...(x.language ? { language: x.language } : {}), ...(x.country ? { country: x.country } : {}) });
const toRun = (x: any): VisRun => ({ id: x.id, projectId: x.project_id, runKey: x.run_key, triggeredBy: x.triggered_by, status: x.status, ...(x.stop_reason ? { stopReason: x.stop_reason } : {}), attempt: x.attempt, quote: x.quote ?? undefined, costUsd: x.cost_usd === null ? null : Number(x.cost_usd), counts: x.counts ?? {}, startedAt: x.started_at, ...(x.finished_at ? { finishedAt: x.finished_at } : {}) });
const toAnswer = (x: any): AnswerRow => ({
  id: x.id, projectId: x.project_id, runId: x.run_id, promptId: x.prompt_id, engineId: x.engine_id, surface: x.surface, modelVersion: x.model_version, jobKey: x.job_key, askedAt: x.asked_at, day: x.day,
  status: x.status, ...(x.reason_id ? { reasonId: x.reason_id } : {}), text: x.text, textHash: x.text_hash, citations: x.citations, sources: x.sources, searchQueries: x.search_queries,
  inputTokens: x.input_tokens, outputTokens: x.output_tokens, costUsd: Number(x.cost_usd), judgeStatus: x.judge_status, ...(x.judge_version ? { judgeVersion: x.judge_version } : {}),
});
const ANSWER_COLS = "id, project_id, run_id, prompt_id, engine_id, surface, model_version, job_key, asked_at, to_char(day,'YYYY-MM-DD') AS day, status, reason_id, text, text_hash, citations, sources, search_queries, input_tokens, output_tokens, cost_usd, judge_status, judge_version";
const isUnique = (e: unknown, constraint?: string): boolean => (e as { code?: string; constraint?: string }).code === "23505" && (!constraint || (e as { constraint?: string }).constraint === constraint);

export function pgVisStore(pool: pg.Pool): VisStore {
  return {
    async getSettings(p) {
      const r = await pool.query("SELECT * FROM app.vis_settings WHERE project_id = $1", [p]);
      return r.rows[0] ? toSettings(r.rows[0]) : DEFAULT_SETTINGS(p);
    },
    async saveSettings(s) {
      const r = await pool.query(
        `INSERT INTO app.vis_settings (project_id, engines, cadence, timezone, max_usd_run, max_usd_month, paused, seeded_brief_version, crawl_page_cap, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now())
         ON CONFLICT (project_id) DO UPDATE SET engines = EXCLUDED.engines, cadence = EXCLUDED.cadence, timezone = EXCLUDED.timezone, max_usd_run = EXCLUDED.max_usd_run,
           max_usd_month = EXCLUDED.max_usd_month, paused = EXCLUDED.paused, seeded_brief_version = EXCLUDED.seeded_brief_version, crawl_page_cap = EXCLUDED.crawl_page_cap, updated_at = now() RETURNING *`,
        [s.projectId, s.engines, s.cadence, s.timezone, s.maxUsdRun, s.maxUsdMonth, s.paused, s.seededBriefVersion, s.crawlPageCap],
      );
      return toSettings(r.rows[0]);
    },
    async listEntities(p) { return (await pool.query("SELECT * FROM app.vis_entities WHERE project_id = $1 ORDER BY kind DESC, name, id", [p])).rows.map(toEntity); },
    async saveEntity(e) {
      try {
        const r = await pool.query(
          `INSERT INTO app.vis_entities (id, project_id, kind, name, domains, aliases, entity_key, source, enabled) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (project_id, entity_key) DO UPDATE SET kind = EXCLUDED.kind, name = EXCLUDED.name, domains = EXCLUDED.domains, aliases = EXCLUDED.aliases, source = EXCLUDED.source, enabled = EXCLUDED.enabled
           RETURNING *`,
          [e.id, e.projectId, e.kind, e.name, e.domains, e.aliases, e.entityKey, e.source, e.enabled],
        );
        return toEntity(r.rows[0]);
      } catch (err) {
        if (isUnique(err, "vis_entities_one_brand")) throw new VisError("brand_exists");
        throw err;
      }
    },
    async deleteEntity(p, id) { return ((await pool.query("DELETE FROM app.vis_entities WHERE project_id = $1 AND id = $2", [p, id])).rowCount ?? 0) > 0; },
    async listPrompts(p) { return (await pool.query("SELECT * FROM app.vis_prompts WHERE project_id = $1 ORDER BY text, id", [p])).rows.map(toPrompt); },
    async savePrompt(x) {
      const r = await pool.query(
        `INSERT INTO app.vis_prompts (id, project_id, text, text_hash, tags, system_tags, source, enabled, language, country) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (project_id, text_hash) DO UPDATE SET tags = EXCLUDED.tags, system_tags = EXCLUDED.system_tags, enabled = EXCLUDED.enabled, language = EXCLUDED.language, country = EXCLUDED.country
         RETURNING *`,
        [x.id, x.projectId, x.text, x.textHash, x.tags, x.systemTags, x.source, x.enabled, x.language ?? null, x.country ?? null],
      );
      return toPrompt(r.rows[0]);
    },
    async claimRun({ projectId, runKey, triggeredBy, now, staleAfterMs = STALE_RUN_MS }) {
      const ins = await pool.query(
        `INSERT INTO app.vis_runs (id, project_id, run_key, triggered_by, status, attempt, started_at) VALUES ($1,$2,$3,$4,'running',1,$5)
         ON CONFLICT (project_id, run_key) DO NOTHING RETURNING id`,
        [newVisRunId(), projectId, runKey, triggeredBy, now],
      );
      if (ins.rows[0]) return { kind: "new", runId: ins.rows[0].id, attempt: 1 };
      const take = await pool.query(
        `UPDATE app.vis_runs SET status = 'running', attempt = attempt + 1, started_at = $3, finished_at = NULL
         WHERE project_id = $1 AND run_key = $2 AND (status = 'failed' OR (status = 'running' AND started_at < $4)) RETURNING id, attempt`,
        [projectId, runKey, now, new Date(now.getTime() - staleAfterMs)],
      );
      if (take.rows[0]) return { kind: "resumed", runId: take.rows[0].id, attempt: take.rows[0].attempt };
      const cur = await pool.query("SELECT id, status FROM app.vis_runs WHERE project_id = $1 AND run_key = $2", [projectId, runKey]);
      if (!cur.rows[0]) throw new Error("run row vanished while claiming");
      return { kind: "duplicate", runId: cur.rows[0].id, status: cur.rows[0].status as RunStatus };
    },
    async finishRun(p, id, f) {
      await pool.query(
        "UPDATE app.vis_runs SET status = $3, stop_reason = $4, quote = $5, cost_usd = $6, counts = $7, finished_at = $8 WHERE project_id = $1 AND id = $2",
        [p, id, f.status, f.stopReason ?? null, f.quote === undefined ? null : JSON.stringify(f.quote), f.costUsd, JSON.stringify(f.counts), f.now],
      );
    },
    async getRun(p, id) {
      const r = await pool.query("SELECT * FROM app.vis_runs WHERE project_id = $1 AND id = $2", [p, id]);
      return r.rows[0] ? toRun(r.rows[0]) : undefined;
    },
    async jobDone(p, k) { return ((await pool.query("SELECT 1 FROM app.vis_answers WHERE project_id = $1 AND job_key = $2", [p, k])).rowCount ?? 0) > 0; },
    async insertAnswer(a) {
      const r = await pool.query(
        `INSERT INTO app.vis_answers (id, project_id, run_id, prompt_id, engine_id, surface, model_version, job_key, asked_at, day, status, reason_id, text, text_hash, citations, sources, search_queries,
           input_tokens, output_tokens, cost_usd, judge_status, judge_version)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
         ON CONFLICT (project_id, job_key) DO NOTHING RETURNING id`,
        [a.id, a.projectId, a.runId, a.promptId, a.engineId, a.surface, a.modelVersion, a.jobKey, a.askedAt, a.day, a.status, a.reasonId ?? null, a.text, a.textHash, JSON.stringify(a.citations), JSON.stringify(a.sources),
          a.searchQueries, a.inputTokens, a.outputTokens, a.costUsd, a.judgeStatus, a.judgeVersion ?? null],
      );
      return r.rows[0] ? "inserted" : "ignored";
    },
    async pendingAnswers(p, runId) {
      return (await pool.query(`SELECT ${ANSWER_COLS} FROM app.vis_answers WHERE project_id = $1 AND run_id = $2 AND status = 'ok' AND judge_status = 'pending' ORDER BY asked_at, id`, [p, runId])).rows.map(toAnswer);
    },
    async markJudged(p, id, status, version) {
      await pool.query("UPDATE app.vis_answers SET judge_status = $3, judge_version = $4 WHERE project_id = $1 AND id = $2", [p, id, status, version ?? null]);
    },
    async writeMentions(rows) {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        for (const m of rows) {
          await c.query(
            `INSERT INTO app.vis_mentions (project_id, answer_id, entity_id, judge_version, verdict, mentioned, position, quote_start, quote_end, quote, judge_kind, judge_model, confidence)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
             ON CONFLICT (answer_id, entity_id, judge_version) DO UPDATE SET verdict = EXCLUDED.verdict, mentioned = EXCLUDED.mentioned, position = EXCLUDED.position,
               quote_start = EXCLUDED.quote_start, quote_end = EXCLUDED.quote_end, quote = EXCLUDED.quote, judge_kind = EXCLUDED.judge_kind, judge_model = EXCLUDED.judge_model, confidence = EXCLUDED.confidence`,
            [m.projectId, m.answerId, m.entityId, m.judgeVersion, m.verdict, m.mentioned, m.position ?? null, m.quoteStart ?? null, m.quoteEnd ?? null, m.quote ?? null, m.judgeKind, m.judgeModel, m.confidence ?? null],
          );
        }
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK");
        throw e;
      } finally {
        c.release();
      }
    },
    async rebuildDaily(p, day) {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await c.query("DELETE FROM app.vis_daily WHERE project_id = $1 AND day = $2", [p, day]);
        await c.query(
          `INSERT INTO app.vis_daily (project_id, day, engine_id, prompt_id, entity_id, answers, mentioned, position_sum, positioned, positive, neutral, mixed, negative)
           SELECT a.project_id, a.day, a.engine_id, a.prompt_id, m.entity_id,
             count(*)::int,
             (count(*) FILTER (WHERE m.mentioned))::int,
             coalesce(sum(m.position) FILTER (WHERE m.mentioned), 0)::int,
             (count(m.position) FILTER (WHERE m.mentioned))::int,
             (count(*) FILTER (WHERE m.verdict = 'positive'))::int, (count(*) FILTER (WHERE m.verdict = 'neutral'))::int,
             (count(*) FILTER (WHERE m.verdict = 'mixed'))::int, (count(*) FILTER (WHERE m.verdict = 'negative'))::int
           FROM app.vis_answers a JOIN app.vis_mentions m ON m.project_id = a.project_id AND m.answer_id = a.id AND m.judge_version = a.judge_version
           WHERE a.project_id = $1 AND a.day = $2 AND a.status = 'ok' AND a.judge_status = 'judged'
           GROUP BY a.project_id, a.day, a.engine_id, a.prompt_id, m.entity_id`,
          [p, day],
        );
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK");
        throw e;
      } finally {
        c.release();
      }
    },
    async readRollups(p, fromDay) {
      const r = await pool.query(
        `SELECT to_char(day,'YYYY-MM-DD') AS day, engine_id, prompt_id, entity_id, answers, mentioned, position_sum, positioned, positive, neutral, mixed, negative
         FROM app.vis_daily WHERE project_id = $1 AND day >= $2 ORDER BY day, engine_id, prompt_id, entity_id`,
        [p, fromDay],
      );
      return r.rows.map((x: any): DailyCell => ({ day: x.day, engineId: x.engine_id, promptId: x.prompt_id, entityId: x.entity_id, answers: x.answers, mentioned: x.mentioned, positionSum: x.position_sum, positioned: x.positioned, positive: x.positive, neutral: x.neutral, mixed: x.mixed, negative: x.negative }));
    },
    async readAnswers(p, q) {
      const r = await pool.query(
        `SELECT ${ANSWER_COLS} FROM app.vis_answers WHERE project_id = $1 AND day >= $2 AND ($3::text IS NULL OR engine_id = $3) ORDER BY asked_at DESC, id LIMIT $4`,
        [p, q.fromDay, q.engineId ?? null, q.limit],
      );
      return r.rows.map(toAnswer);
    },
    async readMentions(p, ids) {
      if (ids.length === 0) return [];
      const r = await pool.query("SELECT * FROM app.vis_mentions WHERE project_id = $1 AND answer_id = ANY($2)", [p, ids]);
      return r.rows.map((x: any): MentionRow => ({
        projectId: x.project_id, answerId: x.answer_id, entityId: x.entity_id, judgeVersion: x.judge_version, verdict: x.verdict, mentioned: x.mentioned,
        ...(x.position !== null ? { position: x.position } : {}), ...(x.quote_start !== null ? { quoteStart: x.quote_start, quoteEnd: x.quote_end } : {}), ...(x.quote !== null ? { quote: x.quote } : {}),
        judgeKind: x.judge_kind, judgeModel: x.judge_model, ...(x.confidence !== null ? { confidence: x.confidence } : {}),
      }));
    },
    async lastRunAt(p) {
      const r = await pool.query("SELECT max(finished_at) AS t FROM app.vis_runs WHERE project_id = $1", [p]);
      return r.rows[0]?.t ?? undefined;
    },
    async monthSpendUsd(p, month) {
      const r = await pool.query("SELECT coalesce(sum(cost_usd), 0) AS s FROM app.vis_answers WHERE project_id = $1 AND to_char(day,'YYYY-MM') = $2", [p, month]);
      return Number(r.rows[0].s);
    },
  };
}
