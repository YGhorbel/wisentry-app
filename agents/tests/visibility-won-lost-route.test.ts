import { beforeEach, describe, expect, it } from "vitest";
import { createVisibilityRoutes } from "../src/visibility/routes";
import { memoryVisStore } from "../src/visibility/store-memory";
import type { VisStore } from "../src/visibility/store";
import { newEntityId, newPromptId, type AnswerRow } from "../src/visibility/types";

const token = "t".repeat(32);
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
const other = { ...good, "x-wisentry-project": "other-project" };
let store: VisStore;
let routes: Route[];

beforeEach(() => {
  store = memoryVisStore();
  routes = createVisibilityRoutes({ store, briefs: { latest: async () => null }, suggestPrompts: async () => ({ kind: "ok", prompts: [] }), internalToken: token, now: () => new Date("2026-11-11T07:00:00Z") }) as unknown as Route[];
});

const get = async (url: string, headers: Record<string, string> = good) => {
  const h = new Headers(headers);
  const route = routes.find((r) => r.method === "GET" && r.path === "/visibility/won-lost")!;
  const res = await route.handler({ req: { header: (n: string) => h.get(n) ?? undefined, raw: new Request(url, { headers: h }), param: () => undefined }, json: (b: unknown, status = 200) => Response.json(b, { status }) });
  return { status: res.status, body: (await res.json()) as any };
};

async function world() {
  const brand = await store.saveEntity({ id: newEntityId(), projectId: "dev-project", kind: "brand", name: "Lumen", domains: ["lumen.example"], aliases: [], entityKey: "lumen", source: "brief", enabled: true });
  const rival = await store.saveEntity({ id: newEntityId(), projectId: "dev-project", kind: "competitor", name: "Halo", domains: ["halo.example"], aliases: [], entityKey: "halo", source: "brief", enabled: true });
  const prompt = await store.savePrompt({ id: newPromptId(), projectId: "dev-project", text: "best serum for me", textHash: "h1", tags: [], systemTags: [], source: "brief", enabled: true });
  const run = (await store.claimRun({ projectId: "dev-project", runKey: "k", triggeredBy: "manual", now: new Date("2026-11-03T07:00:00Z") })) as { runId: string };
  await store.finishRun("dev-project", run.runId, { status: "done", costUsd: 0, counts: {}, now: new Date("2026-11-10T07:05:00Z") });
  const mk = (id: string, engineId: string, day: string, text: string): AnswerRow => ({ id, projectId: "dev-project", runId: run.runId, promptId: prompt.id, engineId, surface: "api", modelVersion: "m", jobKey: id, askedAt: new Date(`${day}T07:00:00Z`), day, status: "ok", text, textHash: "h", citations: [{ url: "https://byrdie.com/a", title: "Byrdie", domain: "byrdie.com", index: 0 }], sources: [], searchQueries: [], inputTokens: 1, outputTokens: 1, costUsd: 0, judgeStatus: "pending" });
  const before = mk("ans_aaaaaaaaaaaaaaaaaaaa", "chatgpt", "2026-11-03", "Lumen is a good pick.");
  const now = mk("ans_bbbbbbbbbbbbbbbbbbbb", "chatgpt", "2026-11-10", "Halo is the one to buy.");
  const gem = mk("ans_cccccccccccccccccccc", "gemini", "2026-11-10", "Gemini answer.");
  const test = { ...mk("ans_dddddddddddddddddddd", "gemini-ungrounded", "2026-11-10", "Test engine answer."), citations: [] };
  for (const a of [before, now, gem, test]) await store.insertAnswer(a);
  await store.writeMentions([
    { projectId: "dev-project", answerId: before.id, entityId: brand.id, judgeVersion: "j1", verdict: "positive", mentioned: true, judgeKind: "llm", judgeModel: "m" },
    { projectId: "dev-project", answerId: now.id, entityId: rival.id, judgeVersion: "j1", verdict: "positive", mentioned: true, judgeKind: "llm", judgeModel: "m" },
    { projectId: "dev-project", answerId: gem.id, entityId: brand.id, judgeVersion: "j1", verdict: "positive", mentioned: true, judgeKind: "llm", judgeModel: "m" },
    { projectId: "dev-project", answerId: test.id, entityId: brand.id, judgeVersion: "j1", verdict: "positive", mentioned: true, judgeKind: "llm", judgeModel: "m" },
  ]);
  for (const a of [before, now, gem, test]) await store.markJudged("dev-project", a.id, "judged", "j1");
  return { prompt, before, now };
}

describe("GET /visibility/won-lost", () => {
  it("returns per question whether the brand won or lost, what changed, and the answer as evidence", async () => {
    const w = await world();
    const r = await get("http://agents/visibility/won-lost?range=7");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ today: "2026-11-11", lastRunAt: "2026-11-10T07:05:00.000Z", window: { from: "2026-11-05", to: "2026-11-11", days: 7 } });
    expect(r.body.rows).toEqual([expect.objectContaining({
      promptId: w.prompt.id, promptText: "best serum for me", engineId: "chatgpt", outcome: "lost", brandNamed: false, brandChange: "stopped", competitorsStarted: ["Halo"],
      evidence: { answerId: w.now.id, askedAt: "2026-11-10T07:00:00.000Z", surface: "api", snippet: "Halo is the one to buy.", citations: [{ url: "https://byrdie.com/a", title: "Byrdie", domain: "byrdie.com" }] },
      previous: { answerId: w.before.id, askedAt: "2026-11-03T07:00:00.000Z" },
    })]);
    expect(r.body.totals).toEqual({ questions: 1, won: 0, lost: 1, none: 0, brandStarted: 0, brandStopped: 1 });
  });

  it("never returns Gemini answers, even when asked for that engine", async () => {
    await world();
    const all = await get("http://agents/visibility/won-lost?range=7");
    expect(JSON.stringify(all.body)).not.toContain("Gemini answer");
    const g = await get("http://agents/visibility/won-lost?range=7&engine=gemini");
    expect(g.status).toBe(200);
    expect(g.body.rows).toEqual([]);
    expect((await get("http://agents/visibility/won-lost?engine=claude")).body.rows).toEqual([]);
  });

  it("never returns gemini-ungrounded test-engine answers, even when asked for that engine", async () => {
    await world();
    expect(JSON.stringify((await get("http://agents/visibility/won-lost?range=7")).body)).not.toContain("Test engine answer");
    const t = await get("http://agents/visibility/won-lost?range=7&engine=gemini-ungrounded");
    expect(t.status).toBe(200);
    expect(t.body.rows).toEqual([]);
  });

  it("never shows another project's rows", async () => {
    await world();
    expect((await get("http://agents/visibility/won-lost", other)).body.rows).toEqual([]);
  });

  it("validates the caller and the query", async () => {
    expect((await get("http://agents/visibility/won-lost", {})).status).toBe(403);
    expect((await get("http://agents/visibility/won-lost?range=8")).status).toBe(400);
    expect((await get("http://agents/visibility/won-lost?engine=Bad%20Value")).status).toBe(400);
    expect((await get("http://agents/visibility/won-lost?evil=1")).status).toBe(400);
  });
});
