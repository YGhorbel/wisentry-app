import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyBrief, type Brief } from "../src/brief/schema";
import { createGapListRoute } from "../src/visibility/gap-list-route";
import { memoryVisStore } from "../src/visibility/store-memory";
import type { VisStore } from "../src/visibility/store";
import { newEntityId, newPromptId, type AnswerRow } from "../src/visibility/types";

const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
const other = { ...good, "x-wisentry-project": "other-project" };
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };

let store: VisStore;
let brief: Brief | null;
const now = () => new Date("2026-11-11T07:00:00Z");
const route = (extra: Record<string, unknown> = {}) =>
  createGapListRoute({ store, briefs: { latest: async (p) => (p === "dev-project" ? brief : null) }, internalToken: token, now, ...extra }) as unknown as Route;
const get = async (r: Route, url = "http://agents/visibility/gap-list", headers: Record<string, string> = good) => {
  const h = new Headers(headers);
  const res = await r.handler({ req: { header: (n: string) => h.get(n) ?? undefined, raw: new Request(url, { headers: h }), param: () => undefined }, json: (b: unknown, status = 200) => Response.json(b, { status }) });
  return { status: res.status, body: (await res.json()) as any };
};

async function world() {
  await store.saveEntity({ id: newEntityId(), projectId: "dev-project", kind: "brand", name: "Lumen", domains: ["lumen.example"], aliases: [], entityKey: "lumen", source: "brief", enabled: true });
  const rival = await store.saveEntity({ id: newEntityId(), projectId: "dev-project", kind: "competitor", name: "Glow", domains: ["glow.example"], aliases: [], entityKey: "glow", source: "brief", enabled: true });
  const p1 = await store.savePrompt({ id: newPromptId(), projectId: "dev-project", text: "best vitamin c serum", textHash: "h1", tags: ["compare"], systemTags: [], source: "brief", enabled: true });
  const p2 = await store.savePrompt({ id: newPromptId(), projectId: "dev-project", text: "where to buy serum", textHash: "h2", tags: [], systemTags: [], source: "brief", enabled: true });
  const run = (await store.claimRun({ projectId: "dev-project", runKey: "k", triggeredBy: "manual", now: new Date("2026-11-10T07:00:00Z") })) as { runId: string };
  const base = {
    projectId: "dev-project", runId: run.runId, surface: "api" as const, modelVersion: "m", askedAt: new Date("2026-11-10T07:00:00Z"), day: "2026-11-10", status: "ok" as const,
    text: "answer", textHash: "h", sources: [], searchQueries: [], inputTokens: 1, outputTokens: 1, costUsd: 0, judgeStatus: "pending" as const,
  };
  const a1: AnswerRow = { ...base, id: "ans_aaaaaaaaaaaaaaaaaaaa", promptId: p1.id, engineId: "chatgpt", jobKey: "j1",
    citations: [{ url: "https://byrdie.com/a", title: "Byrdie", domain: "byrdie.com", index: 0 }, { url: "https://glow.example/x", title: "Glow", domain: "glow.example", index: 1 }] };
  const a2: AnswerRow = { ...base, id: "ans_bbbbbbbbbbbbbbbbbbbb", promptId: p2.id, engineId: "perplexity", jobKey: "j2",
    citations: [{ url: "https://shop.example/serum", domain: "shop.example", index: 0 }] };
  for (const a of [a1, a2]) await store.insertAnswer(a);
  await store.writeMentions([{ projectId: "dev-project", answerId: a1.id, entityId: rival.id, judgeVersion: "j1", verdict: "neutral", mentioned: true, judgeKind: "llm", judgeModel: "m" }]);
  for (const a of [a1, a2]) await store.markJudged("dev-project", a.id, "judged", "j1");
}

beforeEach(() => {
  store = memoryVisStore();
  brief = emptyBrief({ projectId: "dev-project", sourceUrl: "https://www.shop.example/home", createdBy: "site" });
});

describe("GET /visibility/gap-list", () => {
  it("is a GET on /visibility/gap-list and refuses callers without the token or identity", async () => {
    const r = route();
    expect([r.method, r.path]).toEqual(["GET", "/visibility/gap-list"]);
    for (const h of [{}, { ...good, authorization: "Bearer nope" }, { authorization: good.authorization, "x-wisentry-user": "dev-user" }]) {
      expect((await get(r, undefined, h as Record<string, string>)).status).toBe(403);
    }
  });

  it("rejects an unknown or malformed query", async () => {
    for (const q of ["?range=12", "?engine=Bad Engine", "?project=x"]) expect((await get(route(), `http://agents/visibility/gap-list${q}`)).status).toBe(400);
  });

  it("labels the cited sources, counts the Brief's site as owned and lists the gap questions", async () => {
    await world();
    const r = await get(route());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      today: "2026-11-11", window: { from: "2026-10-13", to: "2026-11-11", days: 30 },
      answers: 2, questions: 2, gapQuestions: 1, ownedDomains: ["lumen.example", "shop.example"], counts: { owned: 1, earned: 1, competitor: 1 },
    });
    expect(r.body.sources.map((s: { domain: string; label: string }) => [s.domain, s.label])).toEqual([["byrdie.com", "earned"], ["glow.example", "competitor"], ["shop.example", "owned"]]);
    expect(r.body.gaps).toEqual([{
      promptText: "best vitamin c serum", tags: ["compare"], answers: 1, gapAnswers: 1, lastDay: "2026-11-10",
      engines: [{ engineId: "chatgpt", surface: "api" }], competitors: ["Glow"],
      sources: [
        { domain: "byrdie.com", label: "earned", count: 1, urls: [{ url: "https://byrdie.com/a", title: "Byrdie" }] },
        { domain: "glow.example", label: "competitor", count: 1, urls: [{ url: "https://glow.example/x", title: "Glow" }] },
      ],
    }]);
    expect(JSON.stringify(r.body)).not.toMatch(/ans_|ent_|prm_|vrun_/);
  });

  it("never shows one project's sources to another, and works with no Brief", async () => {
    await world();
    expect((await get(route(), undefined, other)).body).toMatchObject({ answers: 0, sources: [], gaps: [] });
    brief = null;
    const r = await get(route());
    expect(r.body.ownedDomains).toEqual(["lumen.example"]);
    expect(r.body.counts).toEqual({ owned: 0, earned: 2, competitor: 1 });
  });

  it("filters by engine and range", async () => {
    await world();
    expect((await get(route(), "http://agents/visibility/gap-list?engine=claude")).body.answers).toBe(0);
    const r = await get(route(), "http://agents/visibility/gap-list?engine=chatgpt&range=7");
    expect(r.body).toMatchObject({ answers: 1, window: { from: "2026-11-05", days: 7 }, gapQuestions: 1 });
  });

  it("answers 503 with no detail and logs no prompt text when a store fails", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await world();
    store.listPrompts = async () => { throw new Error("best vitamin c serum"); };
    const r = await get(route());
    expect(r).toEqual({ status: 503, body: { error: "Unavailable" } });
    expect(JSON.stringify([...err.mock.calls, ...warn.mock.calls])).not.toMatch(/vitamin|serum/);
    err.mockRestore(); warn.mockRestore();
  });
});
