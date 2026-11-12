import type { VisStore } from "./store";
import { DEFAULT_SETTINGS, VisError, newVisRunId, type AnswerRow, type DailyCell, type Entity, type MentionRow, type Prompt, type Settings, type VisRun } from "./types";

/** Same rules as the Postgres store, in memory: tests and development without a database. */
export const STALE_RUN_MS = 30 * 60_000;

export function memoryVisStore(): VisStore {
  const settings = new Map<string, Settings>();
  const entities: Entity[] = [];
  const prompts: Prompt[] = [];
  const runs: VisRun[] = [];
  const answers: AnswerRow[] = [];
  const mentions = new Map<string, MentionRow>();
  const daily: (DailyCell & { projectId: string })[] = [];
  const mkey = (m: { answerId: string; entityId: string; judgeVersion: string }) => `${m.answerId}|${m.entityId}|${m.judgeVersion}`;

  return {
    async getSettings(p) { return structuredClone(settings.get(p) ?? DEFAULT_SETTINGS(p)); },
    async saveSettings(s) { settings.set(s.projectId, structuredClone(s)); return structuredClone(s); },
    async listEntities(p) { return structuredClone(entities.filter((e) => e.projectId === p)); },
    async saveEntity(e) {
      const same = entities.find((x) => x.projectId === e.projectId && x.entityKey === e.entityKey);
      const otherBrand = entities.find((x) => x.projectId === e.projectId && x.kind === "brand" && x.id !== same?.id);
      if (e.kind === "brand" && otherBrand) throw new VisError("brand_exists");
      if (same) { Object.assign(same, { ...e, id: same.id }); return structuredClone(same); }
      entities.push(structuredClone(e));
      return structuredClone(e);
    },
    async deleteEntity(p, id) {
      const i = entities.findIndex((e) => e.projectId === p && e.id === id);
      if (i < 0) return false;
      entities.splice(i, 1);
      for (const [k, m] of mentions) if (m.entityId === id) mentions.delete(k);
      for (let j = daily.length - 1; j >= 0; j--) if (daily[j].entityId === id) daily.splice(j, 1);
      return true;
    },
    async listPrompts(p) { return structuredClone(prompts.filter((x) => x.projectId === p)); },
    async savePrompt(pr) {
      const same = prompts.find((x) => x.projectId === pr.projectId && x.textHash === pr.textHash);
      if (same) { Object.assign(same, { tags: pr.tags, systemTags: pr.systemTags, enabled: pr.enabled, language: pr.language, country: pr.country }); return structuredClone(same); }
      prompts.push(structuredClone(pr));
      return structuredClone(pr);
    },
    async claimRun({ projectId, runKey, triggeredBy, now, staleAfterMs = STALE_RUN_MS }) {
      const cur = runs.find((r) => r.projectId === projectId && r.runKey === runKey);
      if (!cur) {
        const run: VisRun = { id: newVisRunId(), projectId, runKey, triggeredBy, status: "running", attempt: 1, costUsd: null, counts: {}, startedAt: now };
        runs.push(run);
        return { kind: "new", runId: run.id, attempt: 1 };
      }
      if (cur.status === "failed" || (cur.status === "running" && now.getTime() - cur.startedAt.getTime() > staleAfterMs)) {
        Object.assign(cur, { status: "running", attempt: cur.attempt + 1, startedAt: now, finishedAt: undefined });
        return { kind: "resumed", runId: cur.id, attempt: cur.attempt };
      }
      return { kind: "duplicate", runId: cur.id, status: cur.status };
    },
    async finishRun(p, id, f) {
      const r = runs.find((x) => x.projectId === p && x.id === id);
      if (r) Object.assign(r, { status: f.status, stopReason: f.stopReason, quote: f.quote, costUsd: f.costUsd, counts: f.counts, finishedAt: f.now });
    },
    async getRun(p, id) { return structuredClone(runs.find((x) => x.projectId === p && x.id === id)); },
    async jobDone(p, k) { return answers.some((a) => a.projectId === p && a.jobKey === k); },
    async insertAnswer(a) {
      if (!runs.some((r) => r.projectId === a.projectId && r.id === a.runId)) throw new VisError("unknown_ref");
      if (!prompts.some((x) => x.projectId === a.projectId && x.id === a.promptId)) throw new VisError("unknown_ref");
      if (answers.some((x) => x.projectId === a.projectId && x.jobKey === a.jobKey)) return "ignored";
      answers.push(structuredClone(a));
      return "inserted";
    },
    async pendingAnswers(p, runId) { return structuredClone(answers.filter((a) => a.projectId === p && a.runId === runId && a.status === "ok" && a.judgeStatus === "pending")); },
    async markJudged(p, id, status, version) {
      const a = answers.find((x) => x.projectId === p && x.id === id);
      if (a) { a.judgeStatus = status; a.judgeVersion = version; }
    },
    async writeMentions(rows) { for (const m of rows) mentions.set(mkey(m), structuredClone(m)); },
    async rebuildDaily(p, day) {
      for (let i = daily.length - 1; i >= 0; i--) if (daily[i].projectId === p && daily[i].day === day) daily.splice(i, 1);
      const cells = new Map<string, DailyCell & { projectId: string }>();
      for (const a of answers.filter((x) => x.projectId === p && x.day === day && x.status === "ok" && x.judgeStatus === "judged")) {
        for (const m of mentions.values()) {
          if (m.answerId !== a.id || m.judgeVersion !== a.judgeVersion) continue;
          const k = `${a.engineId}|${a.promptId}|${m.entityId}`;
          const c = cells.get(k) ?? { projectId: p, day, engineId: a.engineId, promptId: a.promptId, entityId: m.entityId, answers: 0, mentioned: 0, positionSum: 0, positioned: 0, positive: 0, neutral: 0, mixed: 0, negative: 0 };
          c.answers++;
          if (m.mentioned) {
            c.mentioned++;
            if (m.position !== undefined) { c.positionSum += m.position; c.positioned++; }
            if (m.verdict === "positive" || m.verdict === "neutral" || m.verdict === "mixed" || m.verdict === "negative") c[m.verdict]++;
          }
          cells.set(k, c);
        }
      }
      daily.push(...cells.values());
    },
    async readRollups(p, fromDay) {
      return daily
        .filter((c) => c.projectId === p && c.day >= fromDay)
        .sort((a, b) => a.day.localeCompare(b.day) || a.engineId.localeCompare(b.engineId) || a.promptId.localeCompare(b.promptId) || a.entityId.localeCompare(b.entityId))
        .map(({ projectId: _p, ...cell }) => cell);
    },
    async readAnswers(p, q) {
      return structuredClone(
        answers
          .filter((a) => a.projectId === p && a.day >= q.fromDay && (!q.engineId || a.engineId === q.engineId))
          .sort((a, b) => b.askedAt.getTime() - a.askedAt.getTime() || a.id.localeCompare(b.id))
          .slice(0, q.limit),
      );
    },
    async readMentions(p, ids) { return structuredClone([...mentions.values()].filter((m) => m.projectId === p && ids.includes(m.answerId))); },
    async lastRunAt(p) {
      const times = runs.filter((r) => r.projectId === p && r.finishedAt).map((r) => r.finishedAt!.getTime());
      return times.length ? new Date(Math.max(...times)) : undefined;
    },
    async monthSpendUsd(p, month) { return answers.filter((a) => a.projectId === p && a.day.startsWith(month)).reduce((s, a) => s + a.costUsd, 0); },
  };
}
