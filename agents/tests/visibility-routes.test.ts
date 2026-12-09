import { beforeEach, describe, expect, it } from "vitest";
import { emptyBrief } from "../src/brief/schema";
import { createVisibilityRoutes } from "../src/visibility/routes";
import { memoryVisStore } from "../src/visibility/store-memory";
import type { VisStore } from "../src/visibility/store";
import { newEntityId, newPromptId, type AnswerRow } from "../src/visibility/types";

const token = "t".repeat(32);
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
const other = { ...good, "x-wisentry-project": "other-project" };

function ctx(method: string, body: unknown, headers: Record<string, string>, params: Record<string, string> = {}) {
  const h = new Headers(headers);
  const raw = new Request("http://agents/x", { method, headers: h, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  return { req: { header: (n: string) => h.get(n) ?? undefined, raw, param: (n: string) => params[n] }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
}
const f = <T,>(value: T) => ({ status: "observed" as const, value, quote: "q" });
let store: VisStore;
let routes: Route[];
let latestBrief: ReturnType<typeof brief> | null;
const brief = (p: string) => ({ ...emptyBrief({ projectId: p, sourceUrl: "https://lumen.example", createdBy: "site" }), version: 1, product: f("Lumen"), competitors: f(["Halo"]), keywords: f(["vitamin c serum"]) });
const find = (method: string, path: string) => routes.find((r) => r.method === method && r.path === path)!;
const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = good, params: Record<string, string> = {}) => {
  const res = await find(method, path).handler(ctx(method, body, headers, params));
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};

beforeEach(() => {
  store = memoryVisStore();
  latestBrief = brief("dev-project");
  routes = createVisibilityRoutes({ store, briefs: { latest: async () => latestBrief as never }, suggestPrompts: async () => ({ kind: "ok", prompts: ["how do I calm a red face"] }), internalToken: token, now: () => new Date("2026-11-11T07:00:00Z") }) as unknown as Route[];
});

describe("visibility routes", () => {
  it("refuses callers without the token or identity", async () => {
    for (const h of [{}, { ...good, authorization: "Bearer nope" }, { authorization: good.authorization, "x-wisentry-user": "dev-user" }, { ...good, "x-wisentry-project": "../x" }]) {
      expect((await call("GET", "/visibility/settings", undefined, h as Record<string, string>)).status).toBe(403);
    }
  });

  it("seeds from the latest Brief, then reads settings, entities and prompts", async () => {
    const s = await call("POST", "/visibility/seed", {});
    expect(s.status).toBe(200);
    expect(s.body.entities).toBe(2);
    const r = await call("GET", "/visibility/settings");
    expect(r.body.settings).toMatchObject({ projectId: "dev-project", cadence: "weekly", seededBriefVersion: 1 });
    expect(r.body.entities.map((e: { kind: string }) => e.kind).sort()).toEqual(["brand", "competitor"]);
    expect(r.body.prompts.length).toBeGreaterThan(0);
  });

  it("answers 404 when there is no Brief to seed from", async () => {
    latestBrief = null;
    expect((await call("POST", "/visibility/seed", {})).status).toBe(404);
  });

  it("never shows one project's rows to another", async () => {
    await call("POST", "/visibility/seed", {});
    const r = await call("GET", "/visibility/settings", undefined, other);
    expect(r.body.entities).toEqual([]);
    expect(r.body.prompts).toEqual([]);
  });

  it("updates settings, and refuses a blocked or unknown engine", async () => {
    const ok = await call("PATCH", "/visibility/settings", { engines: ["chatgpt", "claude"], cadence: "daily", paused: true, maxUsdRun: 0.25 });
    expect(ok.status).toBe(200);
    expect(ok.body.settings).toMatchObject({ engines: ["chatgpt", "claude"], cadence: "daily", paused: true, maxUsdRun: 0.25 });
    const blocked = await call("PATCH", "/visibility/settings", { engines: ["google-ai-overview"] });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error).toBe("target_terms_blocked");
    expect((await call("PATCH", "/visibility/settings", { engines: ["nope"] })).status).toBe(400);
    expect((await call("PATCH", "/visibility/settings", { maxUsdRun: 500 })).status).toBe(400);
    expect((await call("PATCH", "/visibility/settings", { timezone: "Not/AZone" })).status).toBe(400);
    expect((await call("PATCH", "/visibility/settings", { userId: "evil" })).status).toBe(400);
    expect((await store.getSettings("dev-project")).engines).toEqual(["chatgpt", "claude"]);
  });

  it("sets the crawl page cap, resets it with null, and refuses anything but a whole number from 1 to 200", async () => {
    expect((await call("GET", "/visibility/settings")).body.settings.crawlPageCap).toBeNull();
    const ok = await call("PATCH", "/visibility/settings", { crawlPageCap: 20 });
    expect(ok.status).toBe(200);
    expect(ok.body.settings.crawlPageCap).toBe(20);
    expect((await call("PATCH", "/visibility/settings", { paused: true })).body.settings.crawlPageCap).toBe(20); // another field leaves it alone
    for (const bad of [0, -1, 1.5, 201, "20"]) expect((await call("PATCH", "/visibility/settings", { crawlPageCap: bad })).status).toBe(400);
    expect((await store.getSettings("dev-project")).crawlPageCap).toBe(20);
    expect((await call("PATCH", "/visibility/settings", { crawlPageCap: null })).body.settings.crawlPageCap).toBeNull();
    expect((await call("GET", "/visibility/settings", undefined, other)).body.settings.crawlPageCap).toBeNull();
  });

  it("adds, edits and removes a competitor, and refuses to remove the brand", async () => {
    await call("POST", "/visibility/seed", {});
    const made = await call("POST", "/visibility/entities", { name: "Fieldnote", domains: ["fieldnote.example"], aliases: ["Field note"] });
    expect(made.status).toBe(200);
    expect(made.body.entity).toMatchObject({ kind: "competitor", source: "user", entityKey: "fieldnote.example" });
    const id = made.body.entity.id as string;
    const patched = await call("PATCH", "/visibility/entities/:id", { aliases: ["Field note", "FN"], enabled: false }, good, { id });
    expect(patched.body.entity).toMatchObject({ aliases: ["Field note", "FN"], enabled: false });
    expect((await call("DELETE", "/visibility/entities/:id", undefined, good, { id })).status).toBe(200);
    const brand = (await store.listEntities("dev-project")).find((e) => e.kind === "brand")!;
    expect((await call("DELETE", "/visibility/entities/:id", undefined, good, { id: brand.id })).status).toBe(409);
    expect((await call("PATCH", "/visibility/entities/:id", { enabled: false }, other, { id: brand.id })).status).toBe(404);
  });

  it("adds and toggles a prompt, tagging it branded when it names the brand", async () => {
    await call("POST", "/visibility/seed", {});
    const made = await call("POST", "/visibility/prompts", { text: "is Lumen safe for rosacea", tags: ["safety"] });
    expect(made.body.prompt).toMatchObject({ source: "user", systemTags: ["branded"], tags: ["safety"] });
    const again = await call("POST", "/visibility/prompts", { text: "  IS lumen safe for rosacea " });
    expect(again.body.prompt.id).toBe(made.body.prompt.id);
    const off = await call("PATCH", "/visibility/prompts/:id", { enabled: false }, good, { id: made.body.prompt.id });
    expect(off.body.prompt.enabled).toBe(false);
    expect((await call("POST", "/visibility/prompts", { text: "hi" })).status).toBe(400);
    expect((await call("POST", "/visibility/prompts", { text: "x".repeat(401) })).status).toBe(400);
  });

  it("limits writes per project", async () => {
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await call("PATCH", "/visibility/settings", { paused: i % 2 === 0 })).status;
    expect(last).toBe(429);
    expect((await call("PATCH", "/visibility/settings", { paused: true }, other)).status).toBe(200);
  });

  it("rejects an oversized body", async () => {
    expect((await call("POST", "/visibility/prompts", { text: "a".repeat(20_000) })).status).toBe(400);
  });
});

describe("visibility read routes", () => {
  async function judgedWorld() {
    const brand = await store.saveEntity({ id: newEntityId(), projectId: "dev-project", kind: "brand", name: "Lumen", domains: ["lumen.example"], aliases: [], entityKey: "lumen", source: "brief", enabled: true });
    const rival = await store.saveEntity({ id: newEntityId(), projectId: "dev-project", kind: "competitor", name: "Halo", domains: [], aliases: [], entityKey: "halo", source: "brief", enabled: true });
    const prompt = await store.savePrompt({ id: newPromptId(), projectId: "dev-project", text: "best serum for me", textHash: "h1", tags: ["serum"], systemTags: [], source: "brief", enabled: true });
    const run = (await store.claimRun({ projectId: "dev-project", runKey: "k", triggeredBy: "manual", now: new Date("2026-11-10T07:00:00Z") })) as { runId: string };
    await store.finishRun("dev-project", run.runId, { status: "done", costUsd: 0, counts: {}, now: new Date("2026-11-10T07:05:00Z") });
    const mk = (id: string, engineId: string, text: string): AnswerRow => ({ id, projectId: "dev-project", runId: run.runId, promptId: prompt.id, engineId, surface: "api", modelVersion: "m", jobKey: id, askedAt: new Date("2026-11-10T07:00:00Z"), day: "2026-11-10", status: "ok", text, textHash: "h", citations: [{ url: "https://byrdie.com/a", title: "Byrdie", domain: "byrdie.com", index: 0 }], sources: [], searchQueries: [], inputTokens: 1, outputTokens: 1, costUsd: 0, judgeStatus: "pending" });
    const a1 = mk("ans_aaaaaaaaaaaaaaaaaaaa", "chatgpt", "Lumen is great. " + "x".repeat(3000));
    const a2 = mk("ans_bbbbbbbbbbbbbbbbbbbb", "claude", "Nothing specific.");
    await store.insertAnswer(a1); await store.insertAnswer(a2);
    await store.writeMentions([
      { projectId: "dev-project", answerId: a1.id, entityId: brand.id, judgeVersion: "j1", verdict: "positive", mentioned: true, position: 1, judgeKind: "llm", judgeModel: "m" },
      { projectId: "dev-project", answerId: a1.id, entityId: rival.id, judgeVersion: "j1", verdict: "no_info", mentioned: false, judgeKind: "llm", judgeModel: "m" },
      { projectId: "dev-project", answerId: a2.id, entityId: brand.id, judgeVersion: "j1", verdict: "no_info", mentioned: false, judgeKind: "llm", judgeModel: "m" },
      { projectId: "dev-project", answerId: a2.id, entityId: rival.id, judgeVersion: "j1", verdict: "no_info", mentioned: false, judgeKind: "llm", judgeModel: "m" },
    ]);
    await store.markJudged("dev-project", a1.id, "judged", "j1"); await store.markJudged("dev-project", a2.id, "judged", "j1");
    await store.rebuildDaily("dev-project", "2026-11-10");
    return { brand, rival, prompt, a1, a2 };
  }
  const get = async (path: string, url: string, headers: Record<string, string> = good) => {
    const h = new Headers(headers);
    const res = await find("GET", path).handler({ req: { header: (n: string) => h.get(n) ?? undefined, raw: new Request(url, { headers: h }), param: () => undefined }, json: (b: unknown, status = 200) => Response.json(b, { status }) });
    return { status: res.status, body: (await res.json()) as any };
  };

  it("returns the daily counts with entities, prompts, engines and the last run time", async () => {
    const w = await judgedWorld();
    const r = await get("/visibility/rollups", "http://agents/visibility/rollups?fromDay=2026-11-01");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ today: "2026-11-11", lastRunAt: "2026-11-10T07:05:00.000Z" });
    expect(r.body.entities.map((e: { name: string }) => e.name).sort()).toEqual(["Halo", "Lumen"]);
    expect(r.body.prompts).toEqual([{ id: w.prompt.id, text: "best serum for me", tags: ["serum"], enabled: true }]);
    expect(r.body.cells).toHaveLength(4);
    expect(r.body.cells.find((c: { entityId: string; engineId: string }) => c.entityId === w.brand.id && c.engineId === "chatgpt")).toMatchObject({ answers: 1, mentioned: 1, positive: 1, positionSum: 1, positioned: 1 });
  });

  it("validates the query and the caller", async () => {
    expect((await get("/visibility/rollups", "http://agents/visibility/rollups?fromDay=yesterday")).status).toBe(400);
    expect((await get("/visibility/rollups", "http://agents/visibility/rollups?evil=1")).status).toBe(400);
    expect((await get("/visibility/rollups", "http://agents/visibility/rollups", {})).status).toBe(403);
    expect((await get("/visibility/answers", "http://agents/visibility/answers?limit=9999")).status).toBe(400);
  });

  it("lists answers with the brand's verdict, cut text and citations, filtered by engine", async () => {
    const w = await judgedWorld();
    const r = await get("/visibility/answers", "http://agents/visibility/answers?fromDay=2026-11-01&limit=10");
    expect(r.body.answers).toHaveLength(2);
    const a1 = r.body.answers.find((a: { id: string }) => a.id === w.a1.id);
    expect(a1).toMatchObject({ promptText: "best serum for me", engineId: "chatgpt", modelVersion: "m", brandVerdict: "positive", citations: [{ title: "Byrdie", domain: "byrdie.com", url: "https://byrdie.com/a" }] });
    expect(a1.text.length).toBe(2000);
    expect(r.body.answers.find((a: { id: string }) => a.id === w.a2.id).brandVerdict).toBe("no_info");
    const only = await get("/visibility/answers", "http://agents/visibility/answers?fromDay=2026-11-01&engine=claude");
    expect(only.body.answers.map((a: { engineId: string }) => a.engineId)).toEqual(["claude"]);
  });

  it("never shows another project's answers", async () => {
    await judgedWorld();
    const r = await get("/visibility/answers", "http://agents/visibility/answers?fromDay=2026-11-01", other);
    expect(r.body.answers).toEqual([]);
    expect((await get("/visibility/rollups", "http://agents/visibility/rollups", other)).body.cells).toEqual([]);
  });

  it("returns citation and search rollups for the window, and nothing for another project", async () => {
    await judgedWorld();
    const c = await get("/visibility/citations", "http://agents/visibility/citations?range=7");
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ today: "2026-11-11", lastRunAt: "2026-11-10T07:05:00.000Z", total: 2, answers: 2, window: { from: "2026-11-05", to: "2026-11-11", days: 7 } });
    expect(c.body.domains).toEqual([{ domain: "byrdie.com", count: 2, share: 1, category: "other", changePercent: null, exampleTitle: "Byrdie" }]);
    expect(JSON.stringify(c.body)).not.toContain("Nothing specific"); // no answer text in the response
    const s = await get("/visibility/searches", "http://agents/visibility/searches");
    expect(s.status).toBe(200);
    expect(s.body.stats).toMatchObject({ totalRuns: 2, fanoutRuns: 0 }); // the test answers carry no search queries
    expect(s.body.stats.byModel.map((m: { engineId: string; unknown: number }) => [m.engineId, m.unknown])).toEqual([["chatgpt", 1], ["claude", 1]]);
    const none = await get("/visibility/citations", "http://agents/visibility/citations", other);
    expect(none.body).toMatchObject({ total: 0, domains: [] });
  });

  it("returns gaps and what changed, counted from the stored answers and verdicts", async () => {
    const w = await judgedWorld();
    // a2 (claude) names nobody; a1 names the brand. Add a competitor-only judged answer that cites a third-party domain.
    await store.saveEntity({ ...w.rival, domains: ["halo.example"] }); // the shared world's rival has no domain; give it one so its own site can be recognised
    const run = (await store.claimRun({ projectId: "dev-project", runKey: "k2", triggeredBy: "manual", now: new Date("2026-11-10T08:00:00Z") })) as { runId: string };
    const a3: AnswerRow = { ...w.a1, id: "ans_cccccccccccccccccccc", runId: run.runId, jobKey: "ans_cccccccccccccccccccc", text: "Halo wins.", citations: [{ url: "https://byrdie.com/a", title: "Byrdie", domain: "byrdie.com", index: 0 }, { url: "https://halo.example/x", domain: "halo.example", index: 1 }], judgeStatus: "pending", judgeVersion: undefined };
    await store.insertAnswer(a3);
    await store.writeMentions([
      { projectId: "dev-project", answerId: a3.id, entityId: w.brand.id, judgeVersion: "j1", verdict: "no_info", mentioned: false, judgeKind: "llm", judgeModel: "m" },
      { projectId: "dev-project", answerId: a3.id, entityId: w.rival.id, judgeVersion: "j1", verdict: "positive", mentioned: true, position: 1, judgeKind: "llm", judgeModel: "m" },
    ]);
    await store.markJudged("dev-project", a3.id, "judged", "j1");
    const g = await get("/visibility/gaps", "http://agents/visibility/gaps?range=7");
    expect(g.status).toBe(200);
    expect(g.body.contentGaps).toEqual([{ id: w.prompt.id, value: "best serum for me", competitorCitationCount: 1, brandCitationCount: 0, uniqueCompetitors: 1, brandAbsent: true }]);
    expect(g.body.sourceGaps).toMatchObject([{ domain: "byrdie.com", gapAnswers: 1, brandAnswers: 1, competitors: ["Halo"], category: "other" }]);
    expect(g.body.whatsChanged.newDomains.map((d: { domain: string }) => d.domain).sort()).toEqual(["byrdie.com", "halo.example"]);
    expect(JSON.stringify(g.body)).not.toContain("Halo wins"); // no answer text
    expect((await get("/visibility/gaps", "http://agents/visibility/gaps", other)).body.sourceGaps).toEqual([]);
  });

  it("filters the citation, search and gap routes by engine", async () => {
    await judgedWorld(); // a1 is chatgpt, a2 is claude; both cite byrdie.com
    const all = await get("/visibility/citations", "http://agents/visibility/citations?range=7");
    const claude = await get("/visibility/citations", "http://agents/visibility/citations?range=7&engine=claude");
    expect([all.body.total, claude.body.total, claude.body.answers]).toEqual([2, 1, 1]);
    const s = await get("/visibility/searches", "http://agents/visibility/searches?engine=claude");
    expect(s.body.stats.totalRuns).toBe(1);
    expect((await get("/visibility/gaps", "http://agents/visibility/gaps?engine=claude")).status).toBe(200);
    for (const path of ["/visibility/citations", "/visibility/searches", "/visibility/gaps"]) expect((await get(path, `http://agents${path}?engine=Bad%20Value`)).status).toBe(400);
  });

  it("validates the range and the caller on the citation and search routes", async () => {
    for (const path of ["/visibility/citations", "/visibility/searches", "/visibility/gaps"]) {
      expect((await get(path, `http://agents${path}?range=8`)).status).toBe(400);
      expect((await get(path, `http://agents${path}?evil=1`)).status).toBe(400);
      expect((await get(path, `http://agents${path}`, {})).status).toBe(403);
    }
  });
});
