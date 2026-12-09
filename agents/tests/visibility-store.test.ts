import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { sha256 } from "../src/listener/post";
import { memoryVisStore } from "../src/visibility/store-memory";
import { pgVisStore } from "../src/visibility/store-pg";
import type { VisStore } from "../src/visibility/store";
import { DEFAULT_SETTINGS, VisError, newAnswerId, newEntityId, newPromptId, type AnswerRow, type Entity, type MentionRow, type Prompt } from "../src/visibility/types";

const rid = () => Math.random().toString(36).slice(2, 10);
const NOW = new Date("2026-11-11T07:00:00Z");

const entity = (p: string, over: Partial<Entity> = {}): Entity => ({ id: newEntityId(), projectId: p, kind: "competitor", name: "Halo", domains: ["halo.example"], aliases: ["Halo Labs"], entityKey: `halo-${rid()}`, source: "brief", enabled: true, ...over });
const prompt = (p: string, text = `best serum ${rid()}`): Prompt => ({ id: newPromptId(), projectId: p, text, textHash: sha256(text), tags: ["serum"], systemTags: ["non_branded"], source: "brief", enabled: true, language: "en", country: "US" });
const answer = (p: string, runId: string, promptId: string, over: Partial<AnswerRow> = {}): AnswerRow => ({
  id: newAnswerId(), projectId: p, runId, promptId, engineId: "chatgpt", surface: "api", modelVersion: "m1", jobKey: `job-${rid()}`, askedAt: NOW, day: "2026-11-11",
  status: "ok", text: "Lumen and Halo are both good.", textHash: sha256("x"), citations: [{ url: "https://byrdie.com/a", title: "A", domain: "byrdie.com", index: 0 }],
  sources: [], searchQueries: ["best vitamin c serum"], inputTokens: 100, outputTokens: 50, costUsd: 0.02, judgeStatus: "pending", ...over,
});
const mention = (p: string, answerId: string, entityId: string, verdict: MentionRow["verdict"], over: Partial<MentionRow> = {}): MentionRow => ({
  projectId: p, answerId, entityId, judgeVersion: "j1", verdict, mentioned: ["positive", "neutral", "negative", "mixed"].includes(verdict), judgeKind: "llm", judgeModel: "fake", ...over,
});

function contract(name: string, make: () => Promise<{ store: VisStore; a: string; b: string }>) {
  describe(name, () => {
    it("returns default settings, then saved ones", async () => {
      const { store, a } = await make();
      expect(await store.getSettings(a)).toEqual(DEFAULT_SETTINGS(a));
      const saved = await store.saveSettings({ ...DEFAULT_SETTINGS(a), engines: ["chatgpt", "claude"], cadence: "daily", maxUsdRun: 0.25 });
      expect(await store.getSettings(a)).toEqual(saved);
      expect(saved.engines).toEqual(["chatgpt", "claude"]);
    });

    it("keeps the crawl page cap: none by default, then the saved number, then none again", async () => {
      const { store, a, b } = await make();
      expect((await store.getSettings(a)).crawlPageCap).toBeNull();
      await store.saveSettings({ ...(await store.getSettings(a)), crawlPageCap: 15 });
      expect((await store.getSettings(a)).crawlPageCap).toBe(15);
      expect((await store.getSettings(b)).crawlPageCap).toBeNull();
      await store.saveSettings({ ...(await store.getSettings(a)), crawlPageCap: null });
      expect((await store.getSettings(a)).crawlPageCap).toBeNull();
    });

    it("keeps one brand per project and updates an entity by its key", async () => {
      const { store, a, b } = await make();
      await store.saveEntity(entity(a, { kind: "brand", name: "Lumen", entityKey: "lumen" }));
      await expect(store.saveEntity(entity(a, { kind: "brand", name: "Other", entityKey: "other" }))).rejects.toMatchObject({ code: "brand_exists" });
      await store.saveEntity(entity(b, { kind: "brand", name: "Lumen", entityKey: "lumen" })); // another project may have its own brand
      const c1 = await store.saveEntity(entity(a, { entityKey: "halo-x", name: "Halo" }));
      const c2 = await store.saveEntity(entity(a, { entityKey: "halo-x", name: "Halo Labs" }));
      expect(c2.id).toBe(c1.id);
      const list = await store.listEntities(a);
      expect(list.filter((e) => e.entityKey === "halo-x")).toHaveLength(1);
      expect(list.find((e) => e.entityKey === "halo-x")?.name).toBe("Halo Labs");
      expect(await store.deleteEntity(a, c1.id)).toBe(true);
      expect(await store.deleteEntity(a, c1.id)).toBe(false);
      expect(await store.listEntities(b)).toHaveLength(1);
    });

    it("updates a prompt by its text hash", async () => {
      const { store, a } = await make();
      const p1 = await store.savePrompt(prompt(a, "same prompt"));
      const p2 = await store.savePrompt({ ...prompt(a, "same prompt"), tags: ["edited"] });
      expect(p2.id).toBe(p1.id);
      const list = await store.listPrompts(a);
      expect(list).toHaveLength(1);
      expect(list[0].tags).toEqual(["edited"]);
    });

    it("claims a run once, resumes a failed one, and reports a duplicate", async () => {
      const { store, a } = await make();
      const first = await store.claimRun({ projectId: a, runKey: "k1", triggeredBy: "schedule", now: NOW });
      expect(first.kind).toBe("new");
      const again = await store.claimRun({ projectId: a, runKey: "k1", triggeredBy: "schedule", now: NOW });
      expect(again).toMatchObject({ kind: "duplicate", runId: (first as { runId: string }).runId, status: "running" });
      await store.finishRun(a, (first as { runId: string }).runId, { status: "failed", stopReason: "engine_error", costUsd: 0.01, counts: { engine_error: 1 }, now: NOW });
      const resumed = await store.claimRun({ projectId: a, runKey: "k1", triggeredBy: "schedule", now: NOW });
      expect(resumed).toMatchObject({ kind: "resumed", attempt: 2 });
      await store.finishRun(a, (first as { runId: string }).runId, { status: "done", costUsd: 0.02, counts: {}, now: NOW });
      expect(await store.claimRun({ projectId: a, runKey: "k1", triggeredBy: "schedule", now: NOW })).toMatchObject({ kind: "duplicate", status: "done" });
      expect((await store.getRun(a, (first as { runId: string }).runId))?.status).toBe("done");
    });

    it("takes over a run that is still marked running after the stale window", async () => {
      const { store, a } = await make();
      const first = (await store.claimRun({ projectId: a, runKey: "k", triggeredBy: "schedule", now: NOW })) as { runId: string };
      const soon = new Date(NOW.getTime() + 60_000);
      expect(await store.claimRun({ projectId: a, runKey: "k", triggeredBy: "schedule", now: soon, staleAfterMs: 30 * 60_000 })).toMatchObject({ kind: "duplicate", status: "running" });
      const later = new Date(NOW.getTime() + 31 * 60_000);
      expect(await store.claimRun({ projectId: a, runKey: "k", triggeredBy: "schedule", now: later, staleAfterMs: 30 * 60_000 })).toMatchObject({ kind: "resumed", runId: first.runId, attempt: 2 });
    });

    it("ignores a second answer with the same job key", async () => {
      const { store, a } = await make();
      const p = await store.savePrompt(prompt(a));
      const run = (await store.claimRun({ projectId: a, runKey: "k", triggeredBy: "manual", now: NOW })) as { runId: string };
      const row = answer(a, run.runId, p.id, { jobKey: "same-job" });
      expect(await store.jobDone(a, "same-job")).toBe(false);
      expect(await store.insertAnswer(row)).toBe("inserted");
      expect(await store.insertAnswer({ ...row, id: newAnswerId() })).toBe("ignored");
      expect(await store.jobDone(a, "same-job")).toBe(true);
    });

    it("refuses an answer that points at a missing prompt or run", async () => {
      const { store, a } = await make();
      const run = (await store.claimRun({ projectId: a, runKey: "k", triggeredBy: "manual", now: NOW })) as { runId: string };
      await expect(store.insertAnswer(answer(a, run.runId, newPromptId()))).rejects.toThrow();
    });

    it("lists pending answers of a run until they are judged", async () => {
      const { store, a } = await make();
      const p = await store.savePrompt(prompt(a));
      const run = (await store.claimRun({ projectId: a, runKey: "k", triggeredBy: "manual", now: NOW })) as { runId: string };
      const ok = answer(a, run.runId, p.id);
      await store.insertAnswer(ok);
      await store.insertAnswer(answer(a, run.runId, p.id, { status: "failed", reasonId: "engine_error", text: "" }));
      expect((await store.pendingAnswers(a, run.runId)).map((x) => x.id)).toEqual([ok.id]);
      await store.markJudged(a, ok.id, "judged", "j1");
      expect(await store.pendingAnswers(a, run.runId)).toEqual([]);
    });

    it("rebuilds daily cells from judged answers, twice with the same result", async () => {
      const { store, a } = await make();
      const brand = await store.saveEntity(entity(a, { kind: "brand", name: "Lumen", entityKey: "lumen" }));
      const rival = await store.saveEntity(entity(a, { entityKey: "halo" }));
      const p = await store.savePrompt(prompt(a));
      const run = (await store.claimRun({ projectId: a, runKey: "k", triggeredBy: "manual", now: NOW })) as { runId: string };
      const a1 = answer(a, run.runId, p.id);
      const a2 = answer(a, run.runId, p.id);
      const a3 = answer(a, run.runId, p.id, { day: "2026-11-10" });
      for (const x of [a1, a2, a3]) await store.insertAnswer(x);
      await store.writeMentions([
        mention(a, a1.id, brand.id, "positive", { position: 1, quote: "Lumen is good", quoteStart: 0, quoteEnd: 13 }),
        mention(a, a1.id, rival.id, "negative", { position: 2 }),
        mention(a, a2.id, brand.id, "no_info"),
        mention(a, a2.id, rival.id, "mixed", { position: 1 }),
        mention(a, a3.id, brand.id, "neutral", { position: 1 }),
      ]);
      for (const x of [a1, a2, a3]) await store.markJudged(a, x.id, "judged", "j1");
      await store.rebuildDaily(a, "2026-11-11");
      await store.rebuildDaily(a, "2026-11-11");
      const cells = (await store.readRollups(a, "2026-11-11")).filter((c) => c.day === "2026-11-11");
      const b = cells.find((c) => c.entityId === brand.id)!;
      const r = cells.find((c) => c.entityId === rival.id)!;
      expect(b).toMatchObject({ engineId: "chatgpt", promptId: p.id, answers: 2, mentioned: 1, positive: 1, positionSum: 1, positioned: 1 });
      expect(r).toMatchObject({ answers: 2, mentioned: 2, negative: 1, mixed: 1, positionSum: 3, positioned: 2 });
      expect(cells).toHaveLength(2);
      expect((await store.readRollups(a, "2026-11-10")).some((c) => c.day === "2026-11-10")).toBe(false); // that day was not rebuilt
      await store.rebuildDaily(a, "2026-11-10");
      expect((await store.readRollups(a, "2026-11-10")).filter((c) => c.day === "2026-11-10")).toHaveLength(1);
    });

    it("leaves unjudged and failed answers out of the daily counts", async () => {
      const { store, a } = await make();
      const brand = await store.saveEntity(entity(a, { kind: "brand", name: "Lumen", entityKey: "lumen" }));
      const p = await store.savePrompt(prompt(a));
      const run = (await store.claimRun({ projectId: a, runKey: "k", triggeredBy: "manual", now: NOW })) as { runId: string };
      const x = answer(a, run.runId, p.id);
      await store.insertAnswer(x);
      await store.writeMentions([mention(a, x.id, brand.id, "positive", { position: 1 })]);
      await store.markJudged(a, x.id, "unjudged");
      await store.rebuildDaily(a, "2026-11-11");
      expect(await store.readRollups(a, "2026-11-01")).toEqual([]);
    });

    it("reads answers newest first with an engine filter and a limit, and sums the month's spend", async () => {
      const { store, a } = await make();
      const p = await store.savePrompt(prompt(a));
      const run = (await store.claimRun({ projectId: a, runKey: "k", triggeredBy: "manual", now: NOW })) as { runId: string };
      const t = (d: string) => new Date(`${d}T07:00:00Z`);
      await store.insertAnswer(answer(a, run.runId, p.id, { engineId: "chatgpt", askedAt: t("2026-11-09"), day: "2026-11-09", costUsd: 0.03 }));
      await store.insertAnswer(answer(a, run.runId, p.id, { engineId: "claude", askedAt: t("2026-11-10"), day: "2026-11-10", costUsd: 0.02 }));
      await store.insertAnswer(answer(a, run.runId, p.id, { engineId: "chatgpt", askedAt: t("2026-11-11"), day: "2026-11-11", costUsd: 0.01 }));
      await store.insertAnswer(answer(a, run.runId, p.id, { engineId: "chatgpt", askedAt: t("2026-10-30"), day: "2026-10-30", costUsd: 5 }));
      const all = await store.readAnswers(a, { fromDay: "2026-11-01", limit: 10 });
      expect(all.map((x) => x.day)).toEqual(["2026-11-11", "2026-11-10", "2026-11-09"]);
      expect((await store.readAnswers(a, { fromDay: "2026-11-01", engineId: "chatgpt", limit: 1 })).map((x) => x.day)).toEqual(["2026-11-11"]);
      expect(await store.monthSpendUsd(a, "2026-11")).toBeCloseTo(0.06, 6);
      expect(await store.monthSpendUsd(a, "2026-10")).toBeCloseTo(5, 6);
      expect(await store.monthSpendUsd(a, "2026-09")).toBe(0);
    });

    it("reads the mention rows of some answers, and the last finished run time", async () => {
      const { store, a, b } = await make();
      const brand = await store.saveEntity(entity(a, { kind: "brand", name: "Lumen", entityKey: "lumen" }));
      const p = await store.savePrompt(prompt(a));
      const run = (await store.claimRun({ projectId: a, runKey: "k", triggeredBy: "manual", now: NOW })) as { runId: string };
      expect(await store.lastRunAt(a)).toBeUndefined();
      const x = answer(a, run.runId, p.id);
      await store.insertAnswer(x);
      await store.writeMentions([mention(a, x.id, brand.id, "positive", { position: 1, quote: "Lumen is good", quoteStart: 0, quoteEnd: 13, confidence: 0.9 })]);
      const rows = await store.readMentions(a, [x.id]);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ verdict: "positive", mentioned: true, position: 1, quote: "Lumen is good", quoteStart: 0, quoteEnd: 13, judgeVersion: "j1" });
      expect(rows[0].confidence).toBeCloseTo(0.9, 5);
      expect(await store.readMentions(a, [])).toEqual([]);
      expect(await store.readMentions(b, [x.id])).toEqual([]);
      const done = new Date("2026-11-11T07:30:00Z");
      await store.finishRun(a, run.runId, { status: "done", costUsd: 0, counts: {}, now: done });
      expect((await store.lastRunAt(a))?.toISOString()).toBe(done.toISOString());
    });

    it("never shows one project's rows to another", async () => {
      const { store, a, b } = await make();
      await store.savePrompt(prompt(a));
      await store.saveEntity(entity(a, { entityKey: "halo" }));
      expect(await store.listPrompts(b)).toEqual([]);
      expect(await store.listEntities(b)).toEqual([]);
      expect(await store.readRollups(b, "2020-01-01")).toEqual([]);
    });
  });
}

contract("memory visibility store", async () => ({ store: memoryVisStore(), a: `test-vis-${rid()}`, b: `test-vis-${rid()}` }));
it("memory store throws VisError", async () => {
  const s = memoryVisStore();
  await s.saveEntity(entity("p1", { kind: "brand", entityKey: "x" }));
  await expect(s.saveEntity(entity("p1", { kind: "brand", entityKey: "y" }))).rejects.toBeInstanceOf(VisError);
});

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
const created: string[] = [];
describe.skipIf(!pool)("postgres visibility store (needs DATABASE_URL and the migrated schema)", () => {
  contract("pg", async () => {
    const a = `test-vis-${rid()}`, b = `test-vis-${rid()}`;
    created.push(a, b);
    return { store: pgVisStore(pool!), a, b };
  });
  it("rejects an update of answer text but allows the judge fields", async () => {
    const a = `test-vis-${rid()}`;
    created.push(a);
    const store = pgVisStore(pool!);
    const p = await store.savePrompt(prompt(a));
    const run = (await store.claimRun({ projectId: a, runKey: "k", triggeredBy: "manual", now: NOW })) as { runId: string };
    const row = answer(a, run.runId, p.id);
    await store.insertAnswer(row);
    await expect(pool!.query("UPDATE app.vis_answers SET text = 'changed' WHERE id = $1", [row.id])).rejects.toThrow(/append-only/);
    await expect(pool!.query("UPDATE app.vis_answers SET judge_status = 'judged', judge_version = 'j1' WHERE id = $1", [row.id])).resolves.toBeDefined();
  });
  afterAll(async () => {
    for (const t of ["vis_daily", "vis_mentions", "vis_answers", "vis_runs", "vis_prompts", "vis_entities", "vis_settings", "project_leases"]) await pool!.query(`DELETE FROM app.${t} WHERE project_id = ANY($1)`, [created]);
    await pool!.end();
  });
});

// Runs without a database: a fake pool that checks the bind count the way Postgres does and stores the row that the
// INSERT column list and VALUES list describe, so CI catches a column that has no placeholder.
describe("postgres visibility store SQL (no database)", () => {
  const fakePool = () => {
    const rows = new Map<string, Record<string, unknown>>();
    const query = async (sql: string, params: unknown[] = []) => {
      const used = new Set([...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
      if (used.size !== params.length) throw new Error(`bind message supplies ${params.length} parameters, but prepared statement requires ${used.size}`);
      if (/^\s*SELECT \* FROM app\.vis_settings/.test(sql)) return { rows: rows.has(params[0] as string) ? [rows.get(params[0] as string)] : [] };
      const ins = /INSERT INTO app\.vis_settings \(([^)]*)\)\s*VALUES \(([\s\S]*?)\)\s*ON CONFLICT/.exec(sql);
      if (!ins) throw new Error("unexpected query in fake pool");
      const cols = ins[1].split(",").map((c) => c.trim());
      const vals = ins[2].split(",").map((v) => v.trim());
      if (cols.length !== vals.length) throw new Error(`INSERT has more target columns than expressions (${cols.length} vs ${vals.length})`);
      const row = Object.fromEntries(cols.map((c, i) => [c, /^\$\d+$/.test(vals[i]) ? params[Number(vals[i].slice(1)) - 1] : vals[i]]));
      rows.set(row.project_id as string, row);
      return { rows: [row] };
    };
    return { query } as unknown as pg.Pool;
  };

  it("saves the crawl page cap into its column", async () => {
    const store = pgVisStore(fakePool());
    const saved = await store.saveSettings({ ...DEFAULT_SETTINGS("p1"), crawlPageCap: 15 });
    expect(saved.crawlPageCap).toBe(15);
    expect((await store.getSettings("p1")).crawlPageCap).toBe(15);
  });
});
