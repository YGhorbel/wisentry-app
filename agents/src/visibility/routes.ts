import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import { CrawlPageCap } from "../crawl-cap";
import type { Brief } from "../brief/schema";
import { citationRollup, windows } from "./citations";
import { competitorKey } from "./competitor-key";
import { ENGINES, findEngine, isSelectableEngine } from "./engines";
import { fanoutRollup } from "./fanout";
import { citationChanges, contentGaps, sourceGaps } from "./gaps";
import { hostFrom } from "./names";
import { namesIn, promptHash, seedFromBrief, type SuggestPrompts } from "./seed";
import type { VisStore } from "./store";
import { isWonLostEngine, wonLost } from "./won-lost";
import { VisError, newEntityId, newPromptId, type Entity, type Prompt } from "./types";

const MAX_BODY_BYTES = 8 * 1024;
const WRITES_PER_MINUTE = 30;
const MAX_USD_RUN = 5;
const MAX_USD_MONTH = 100;

const Host = z.string().trim().toLowerCase().transform((s) => hostFrom(s) ?? "").refine((h) => h !== "", "not a domain");
const Name = z.string().trim().min(1).max(120);
const Alias = z.string().trim().min(1).max(80);
const Timezone = z.string().max(60).refine((tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } }, "unknown time zone");
const SettingsPatch = z.object({
  engines: z.array(z.string().max(40)).max(ENGINES.length).optional(), cadence: z.enum(["daily", "weekly"]).optional(), timezone: Timezone.optional(), paused: z.boolean().optional(),
  maxUsdRun: z.number().min(0).max(MAX_USD_RUN).optional(), maxUsdMonth: z.number().min(0).max(MAX_USD_MONTH).optional(),
  crawlPageCap: CrawlPageCap.nullable().optional(), // Q5: null clears the setting
}).strict();
const EntityCreate = z.object({ name: Name, domains: z.array(Host).max(10).optional(), aliases: z.array(Alias).max(10).optional(), enabled: z.boolean().optional() }).strict();
const EntityPatch = z.object({ name: Name.optional(), domains: z.array(Host).max(10).optional(), aliases: z.array(Alias).max(10).optional(), enabled: z.boolean().optional() }).strict();
const Tag = z.string().trim().min(1).max(40);
const PromptCreate = z.object({ text: z.string().trim().min(5).max(400), tags: z.array(Tag).max(10).optional(), enabled: z.boolean().optional(), language: z.string().trim().min(2).max(35).optional(), country: z.string().trim().min(2).max(60).optional() }).strict();
const PromptPatch = z.object({ tags: z.array(Tag).max(10).optional(), enabled: z.boolean().optional() }).strict();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), "not a date");
const Range = z.enum(["7", "30", "90"]).transform(Number);
const Engine = z.string().max(40).regex(/^[a-z0-9-]+$/);
const MAX_ROLLUP_ANSWERS = 5000;
const Limit = z.coerce.number().int().min(1).max(200);
const SeedBody = z.object({}).strict();
const ID_PARAM = /^(ent|prm)_[a-z0-9]{20}$/;

async function readJson(req: Request): Promise<unknown | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES || !req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
    if (done || !value) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) { void reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  if (size === 0) return null;
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return null; }
}

export type VisibilityRouteDeps = {
  store: VisStore;
  briefs: { latest(projectId: string): Promise<Brief | null> };
  suggestPrompts?: SuggestPrompts;
  internalToken: string;
  now?: () => Date;
};

/**
 * Settings, entities and prompts for the dashboard. Identity comes only from the gateway (bearer token plus user and project headers);
 * the body never names a project. Writes are limited per project, and no response carries answer text.
 */
export function createVisibilityRoutes(deps: VisibilityRouteDeps) {
  const now = deps.now ?? (() => new Date());
  const hits = new Map<string, number[]>();
  const allowed = (projectId: string): boolean => {
    const t = now().getTime();
    const recent = (hits.get(projectId) ?? []).filter((x) => t - x < 60_000);
    if (recent.length >= WRITES_PER_MINUTE) { hits.set(projectId, recent); return false; }
    recent.push(t);
    hits.set(projectId, recent);
    return true;
  };
  type C = { req: { header(n: string): string | undefined; raw: Request; param(n: string): string | undefined }; json(b: unknown, status?: number): Response };
  const identity = (c: C) => resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
  const unavailable = (c: C, step: string, e: unknown) => { logFailure(step, e); return c.json({ error: "Unavailable" }, 503); };

  const snapshot = async (p: string) => ({ settings: await deps.store.getSettings(p), entities: await deps.store.listEntities(p), prompts: await deps.store.listPrompts(p) });
  const brandNames = async (p: string): Promise<string[]> => (await deps.store.listEntities(p)).filter((e) => e.kind === "brand").flatMap((e) => [e.name, ...e.aliases]);

  /** Runs a write: identity, rate limit, body, then the handler. */
  const write = <S extends z.ZodType>(schema: S | null, step: string, run: (c: C, id: { userId: string; projectId: string }, body: z.infer<S>) => Promise<Response>, emptyOk = false) =>
    async (c: C): Promise<Response> => {
      const id = identity(c);
      if (!id) return c.json({ error: "Forbidden" }, 403);
      if (!allowed(id.projectId)) return c.json({ error: "Too many requests" }, 429);
      let body: z.infer<S> = undefined as z.infer<S>;
      if (schema) {
        const parsed = schema.safeParse((await readJson(c.req.raw)) ?? (emptyOk ? {} : undefined));
        if (!parsed.success) return c.json({ error: "Invalid request" }, 400);
        body = parsed.data;
      }
      try { return await run(c, id, body); } catch (e) {
        if (e instanceof VisError) return c.json({ error: e.code }, 409);
        return unavailable(c, step, e);
      }
    };
  const dayOf = (d: Date) => d.toISOString().slice(0, 10);
  const query = (c: C) => Object.fromEntries(new URL(c.req.raw.url).searchParams);

  return [
    registerApiRoute("/visibility/rollups", {
      method: "GET",
      handler: async (c) => {
        const id = identity(c as never);
        if (!id) return c.json({ error: "Forbidden" }, 403);
        const q = z.object({ fromDay: Day.optional() }).strict().safeParse(query(c as never));
        if (!q.success) return c.json({ error: "Invalid request" }, 400);
        const today = dayOf(now());
        const fromDay = q.data.fromDay ?? dayOf(new Date(now().getTime() - 90 * 86_400_000));
        try {
          const [settings, entities, prompts, cells, last] = await Promise.all([deps.store.getSettings(id.projectId), deps.store.listEntities(id.projectId), deps.store.listPrompts(id.projectId), deps.store.readRollups(id.projectId, fromDay), deps.store.lastRunAt(id.projectId)]);
          return c.json({
            today, engines: settings.engines, lastRunAt: last ? last.toISOString() : null,
            entities: entities.map((e) => ({ id: e.id, kind: e.kind, name: e.name, domains: e.domains, enabled: e.enabled })),
            prompts: prompts.map((p) => ({ id: p.id, text: p.text, tags: p.tags, enabled: p.enabled })),
            cells,
          });
        } catch (e) { return unavailable(c as never, "visibility.rollups", e); }
      },
    }),
    registerApiRoute("/visibility/answers", {
      method: "GET",
      handler: async (c) => {
        const id = identity(c as never);
        if (!id) return c.json({ error: "Forbidden" }, 403);
        const q = z.object({ fromDay: Day.optional(), engine: z.string().max(40).optional(), limit: Limit.optional() }).strict().safeParse(query(c as never));
        if (!q.success) return c.json({ error: "Invalid request" }, 400);
        const fromDay = q.data.fromDay ?? dayOf(new Date(now().getTime() - 90 * 86_400_000));
        try {
          const rows = (await deps.store.readAnswers(id.projectId, { fromDay, ...(q.data.engine ? { engineId: q.data.engine } : {}), limit: q.data.limit ?? 50 })).filter((a) => a.status === "ok");
          const brand = (await deps.store.listEntities(id.projectId)).find((e) => e.kind === "brand");
          const mentions = brand && rows.length ? await deps.store.readMentions(id.projectId, rows.map((a) => a.id)) : [];
          const prompts = new Map((await deps.store.listPrompts(id.projectId)).map((p) => [p.id, p.text]));
          return c.json({
            answers: rows.map((a) => ({
              id: a.id, promptId: a.promptId, promptText: prompts.get(a.promptId) ?? "", engineId: a.engineId, modelVersion: a.modelVersion, askedAt: a.askedAt.toISOString(), text: a.text.slice(0, 2000),
              citations: a.citations.slice(0, 20).map((x) => ({ title: x.title ?? x.domain, domain: x.domain, url: x.url })),
              brandVerdict: a.judgeStatus === "judged" ? (mentions.find((m) => m.answerId === a.id && m.entityId === brand?.id && m.judgeVersion === a.judgeVersion)?.verdict ?? null) : null,
            })),
          });
        } catch (e) { return unavailable(c as never, "visibility.answers", e); }
      },
    }),
    registerApiRoute("/visibility/citations", {
      method: "GET",
      handler: async (c) => {
        const id = identity(c as never);
        if (!id) return c.json({ error: "Forbidden" }, 403);
        const q = z.object({ range: Range.optional(), engine: Engine.optional() }).strict().safeParse(query(c as never));
        if (!q.success) return c.json({ error: "Invalid request" }, 400);
        const rangeDays = q.data.range ?? 30;
        const today = dayOf(now());
        try {
          const [answers, entities, last] = await Promise.all([deps.store.readAnswers(id.projectId, { fromDay: windows(today, rangeDays).prevFrom, limit: MAX_ROLLUP_ANSWERS, ...(q.data.engine ? { engineId: q.data.engine } : {}) }), deps.store.listEntities(id.projectId), deps.store.lastRunAt(id.projectId)]);
          return c.json({ today, lastRunAt: last ? last.toISOString() : null, ...citationRollup(answers, entities, { today, rangeDays }) });
        } catch (e) { return unavailable(c as never, "visibility.citations", e); }
      },
    }),
    registerApiRoute("/visibility/gaps", {
      method: "GET",
      handler: async (c) => {
        const id = identity(c as never);
        if (!id) return c.json({ error: "Forbidden" }, 403);
        const q = z.object({ range: Range.optional(), engine: Engine.optional() }).strict().safeParse(query(c as never));
        if (!q.success) return c.json({ error: "Invalid request" }, 400);
        const rangeDays = q.data.range ?? 30;
        const today = dayOf(now());
        try {
          const [answers, entities, prompts, last] = await Promise.all([deps.store.readAnswers(id.projectId, { fromDay: windows(today, rangeDays).prevFrom, limit: MAX_ROLLUP_ANSWERS, ...(q.data.engine ? { engineId: q.data.engine } : {}) }), deps.store.listEntities(id.projectId), deps.store.listPrompts(id.projectId), deps.store.lastRunAt(id.projectId)]);
          const mentions = answers.length ? await deps.store.readMentions(id.projectId, answers.filter((a) => a.judgeStatus === "judged").map((a) => a.id)) : [];
          const opts = { today, rangeDays };
          return c.json({ today, lastRunAt: last ? last.toISOString() : null, window: { ...windows(today, rangeDays), to: today, days: rangeDays },
            contentGaps: contentGaps(answers, entities, prompts, opts), sourceGaps: sourceGaps(answers, mentions, entities, prompts, opts), whatsChanged: citationChanges(answers, entities, opts) });
        } catch (e) { return unavailable(c as never, "visibility.gaps", e); }
      },
    }),
    registerApiRoute("/visibility/won-lost", {
      method: "GET",
      handler: async (c) => {
        const id = identity(c as never);
        if (!id) return c.json({ error: "Forbidden" }, 403);
        const q = z.object({ range: Range.optional(), engine: Engine.optional() }).strict().safeParse(query(c as never));
        if (!q.success) return c.json({ error: "Invalid request" }, 400);
        const rangeDays = q.data.range ?? 30;
        const today = dayOf(now());
        const window = { ...windows(today, rangeDays), to: today, days: rangeDays };
        // Gemini, blocked and unknown engines, and engines without web search (gemini-ungrounded), are never read for this view.
        if (q.data.engine && !isWonLostEngine(q.data.engine)) return c.json({ today, lastRunAt: null, window, rows: [], totals: { questions: 0, won: 0, lost: 0, none: 0, brandStarted: 0, brandStopped: 0 } });
        try {
          const [answers, entities, prompts, last] = await Promise.all([deps.store.readAnswers(id.projectId, { fromDay: window.prevFrom, limit: MAX_ROLLUP_ANSWERS, ...(q.data.engine ? { engineId: q.data.engine } : {}) }), deps.store.listEntities(id.projectId), deps.store.listPrompts(id.projectId), deps.store.lastRunAt(id.projectId)]);
          const judged = answers.filter((a) => a.judgeStatus === "judged").map((a) => a.id);
          const mentions = judged.length ? await deps.store.readMentions(id.projectId, judged) : [];
          return c.json({ today, lastRunAt: last ? last.toISOString() : null, window, ...wonLost(answers, mentions, entities, prompts, { today, rangeDays, ...(q.data.engine ? { engineId: q.data.engine } : {}) }) });
        } catch (e) { return unavailable(c as never, "visibility.won-lost", e); }
      },
    }),
    registerApiRoute("/visibility/searches", {
      method: "GET",
      handler: async (c) => {
        const id = identity(c as never);
        if (!id) return c.json({ error: "Forbidden" }, 403);
        const q = z.object({ range: Range.optional(), engine: Engine.optional() }).strict().safeParse(query(c as never));
        if (!q.success) return c.json({ error: "Invalid request" }, 400);
        const rangeDays = q.data.range ?? 30;
        const today = dayOf(now());
        try {
          const [answers, prompts, last] = await Promise.all([deps.store.readAnswers(id.projectId, { fromDay: windows(today, rangeDays).from, limit: MAX_ROLLUP_ANSWERS, ...(q.data.engine ? { engineId: q.data.engine } : {}) }), deps.store.listPrompts(id.projectId), deps.store.lastRunAt(id.projectId)]);
          return c.json({ today, lastRunAt: last ? last.toISOString() : null, ...fanoutRollup(answers, prompts, { today, rangeDays }) });
        } catch (e) { return unavailable(c as never, "visibility.searches", e); }
      },
    }),
    registerApiRoute("/visibility/settings", {
      method: "GET",
      handler: async (c) => {
        const id = identity(c as never);
        if (!id) return c.json({ error: "Forbidden" }, 403);
        try { return c.json(await snapshot(id.projectId)); } catch (e) { return unavailable(c as never, "visibility.settings", e); }
      },
    }),
    registerApiRoute("/visibility/settings", {
      method: "PATCH",
      handler: write(SettingsPatch, "visibility.settings.patch", async (c, id, body) => {
        for (const e of body.engines ?? []) {
          if (!findEngine(e)) return c.json({ error: "unknown_engine" }, 400);
          if (!isSelectableEngine(e)) return c.json({ error: "target_terms_blocked" }, 400);
        }
        const cur = await deps.store.getSettings(id.projectId);
        const saved = await deps.store.saveSettings({ ...cur, ...(body.engines ? { engines: [...new Set(body.engines)] } : {}), ...(body.cadence ? { cadence: body.cadence } : {}), ...(body.timezone ? { timezone: body.timezone } : {}), ...(body.paused !== undefined ? { paused: body.paused } : {}), ...(body.maxUsdRun !== undefined ? { maxUsdRun: body.maxUsdRun } : {}), ...(body.maxUsdMonth !== undefined ? { maxUsdMonth: body.maxUsdMonth } : {}), ...(body.crawlPageCap !== undefined ? { crawlPageCap: body.crawlPageCap } : {}) });
        return c.json({ settings: saved });
      }) as never,
    }),
    registerApiRoute("/visibility/seed", {
      method: "POST",
      handler: write(SeedBody, "visibility.seed", async (c, id) => {
        const brief = await deps.briefs.latest(id.projectId);
        if (!brief) return c.json({ error: "no_brief" }, 404);
        return c.json(await seedFromBrief(deps.store, brief, { suggestPrompts: deps.suggestPrompts }));
      }, true) as never,
    }),
    registerApiRoute("/visibility/entities", {
      method: "POST",
      handler: write(EntityCreate, "visibility.entity.create", async (c, id, body) => {
        const domains = [...new Set(body.domains ?? [])];
        const entityKey = competitorKey({ name: body.name, domain: domains[0] });
        if ((await deps.store.listEntities(id.projectId)).some((e) => e.entityKey === entityKey)) return c.json({ error: "already_present" }, 409);
        const e: Entity = { id: newEntityId(), projectId: id.projectId, kind: "competitor", name: body.name, domains, aliases: [...new Set(body.aliases ?? [])], entityKey, source: "user", enabled: body.enabled ?? true };
        return c.json({ entity: await deps.store.saveEntity(e) });
      }) as never,
    }),
    registerApiRoute("/visibility/entities/:id", {
      method: "PATCH",
      handler: write(EntityPatch, "visibility.entity.patch", async (c, id, body) => {
        const entityId = c.req.param("id") ?? "";
        const cur = ID_PARAM.test(entityId) ? (await deps.store.listEntities(id.projectId)).find((e) => e.id === entityId) : undefined;
        if (!cur) return c.json({ error: "Not found" }, 404);
        const next: Entity = { ...cur, ...(body.name ? { name: body.name } : {}), ...(body.domains ? { domains: [...new Set(body.domains)] } : {}), ...(body.aliases ? { aliases: [...new Set(body.aliases)] } : {}), ...(body.enabled !== undefined ? { enabled: body.enabled } : {}), source: "user" };
        return c.json({ entity: await deps.store.saveEntity(next) });
      }) as never,
    }),
    registerApiRoute("/visibility/entities/:id", {
      method: "DELETE",
      handler: write(null, "visibility.entity.delete", async (c, id) => {
        const entityId = c.req.param("id") ?? "";
        const cur = ID_PARAM.test(entityId) ? (await deps.store.listEntities(id.projectId)).find((e) => e.id === entityId) : undefined;
        if (!cur) return c.json({ error: "Not found" }, 404);
        if (cur.kind === "brand") return c.json({ error: "brand_cannot_be_removed" }, 409);
        await deps.store.deleteEntity(id.projectId, cur.id);
        return c.json({ ok: true });
      }) as never,
    }),
    registerApiRoute("/visibility/prompts", {
      method: "POST",
      handler: write(PromptCreate, "visibility.prompt.create", async (c, id, body) => {
        const text = body.text.replace(/\s+/g, " ");
        const textHash = promptHash(text);
        const same = (await deps.store.listPrompts(id.projectId)).find((x) => x.textHash === textHash);
        if (same) return c.json({ prompt: same });
        const prompt: Prompt = { id: newPromptId(), projectId: id.projectId, text, textHash, tags: [...new Set(body.tags ?? [])], systemTags: [namesIn(text, await brandNames(id.projectId)) ? "branded" : "non_branded"], source: "user", enabled: body.enabled ?? true, ...(body.language ? { language: body.language } : {}), ...(body.country ? { country: body.country } : {}) };
        return c.json({ prompt: await deps.store.savePrompt(prompt) });
      }) as never,
    }),
    registerApiRoute("/visibility/prompts/:id", {
      method: "PATCH",
      handler: write(PromptPatch, "visibility.prompt.patch", async (c, id, body) => {
        const promptId = c.req.param("id") ?? "";
        const cur = ID_PARAM.test(promptId) ? (await deps.store.listPrompts(id.projectId)).find((x) => x.id === promptId) : undefined;
        if (!cur) return c.json({ error: "Not found" }, 404);
        return c.json({ prompt: await deps.store.savePrompt({ ...cur, ...(body.tags ? { tags: [...new Set(body.tags)] } : {}), ...(body.enabled !== undefined ? { enabled: body.enabled } : {}) }) });
      }) as never,
    }),
  ];
}
